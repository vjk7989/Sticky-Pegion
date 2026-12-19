// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {createDept, deleteDept, departmentTree, displayName, patchDept, usePeople} from '../people_store';
import {sp} from '../style_tokens';
import type {Department, DepartmentPatch} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    name: {fontWeight: 600},
    grow: {flex: 1, display: 'flex', alignItems: 'center', gap: sp.space12},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const DepartmentsTab = () => {
    const {users, profiles, departments, canAdmin} = usePeople();
    const [dialog, setDialog] = useState<'new' | Department | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');

    const tree = departmentTree(departments);
    const userById = new Map(users.map((u) => [u.id, u]));
    const memberCount = (id: string) => Object.values(profiles).filter((p) => p.department_id === id).length;

    // The department and everything below it: the tree is pre-order, so descendants follow it with a greater depth.
    const selfAndDescendants = (id: string) => {
        const out = new Set<string>();
        const start = tree.findIndex((n) => n.dept.id === id);
        if (start < 0) {
            return out;
        }
        out.add(id);
        for (let i = start + 1; i < tree.length && tree[i].depth > tree[start].depth; i++) {
            out.add(tree[i].dept.id);
        }
        return out;
    };

    const remove = async (d: Department) => {
        setError('');
        try {
            await deleteDept(d.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        setConfirmFor('');
    };

    const dialogView = () => {
        if (!dialog) {
            return null;
        }
        const editing = dialog === 'new' ? null : dialog;
        const excluded = editing ? selfAndDescendants(editing.id) : new Set<string>();
        const fields: FormField[] = [
            {key: 'name', label: 'Name', type: 'text', required: true, maxLength: 128},
            {key: 'parent_id', label: 'Parent', type: 'select', options: [{value: '', label: 'None'}, ...departments.filter((d) => !excluded.has(d.id)).map((d) => ({value: d.id, label: d.name}))]},
            {key: 'head_user_id', label: 'Head', type: 'select', options: [{value: '', label: 'None'}, ...users.map((u) => ({value: u.id, label: displayName(u)}))]},
        ];
        if (!editing) {
            return (
                <FormDialog
                    title='New department'
                    fields={fields}
                    initial={{}}
                    submitLabel='Create'
                    onSubmit={(v) => createDept({name: v.name, parent_id: v.parent_id, head_user_id: v.head_user_id})}
                    onClose={() => setDialog(null)}
                />
            );
        }
        const initial = {name: editing.name, parent_id: editing.parent_id, head_user_id: editing.head_user_id};
        return (
            <FormDialog
                title='Edit department'
                fields={fields}
                initial={initial}
                submitLabel='Save'
                onSubmit={async (v) => {
                    const patch: DepartmentPatch = {};
                    if (v.name !== initial.name) {
                        patch.name = v.name;
                    }
                    if (v.parent_id !== initial.parent_id) {
                        patch.parent_id = v.parent_id;
                    }
                    if (v.head_user_id !== initial.head_user_id) {
                        patch.head_user_id = v.head_user_id;
                    }
                    if (Object.keys(patch).length > 0) {
                        await patchDept(editing.id, patch);
                    }
                }}
                onClose={() => setDialog(null)}
            />
        );
    };

    return (
        <div style={styles.root}>
            {canAdmin && (
                <div style={styles.bar}>
                    <button
                        type='button'
                        style={control.buttonPrimary}
                        onClick={() => setDialog('new')}
                    >
                        {icon('plus')}{' New department'}
                    </button>
                </div>
            )}
            <ErrorBanner message={error}/>
            {tree.length === 0 && <div style={styles.muted}>{'No departments yet.'}</div>}
            {tree.map(({dept: d, depth}) => (
                <div
                    key={d.id}
                    style={{...styles.row, paddingLeft: `calc(${sp.space8} + ${depth} * ${sp.space24})`}}
                >
                    <div style={styles.grow}>
                        <span style={styles.name}>{d.name}</span>
                        {d.head_user_id && <span style={styles.muted}>{`Head: ${userById.has(d.head_user_id) ? displayName(userById.get(d.head_user_id)!) : d.head_user_id}`}</span>}
                        <span style={styles.muted}>{`${memberCount(d.id)} members`}</span>
                    </div>
                    {canAdmin && (
                        <div style={styles.actions}>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Edit ${d.name}`}
                                onClick={() => setDialog(d)}
                            >
                                {icon('pencil-outline')}
                            </button>
                            {confirmFor === d.id ? (
                                <>
                                    <span>{`Delete "${d.name}"?`}</span>
                                    <button
                                        type='button'
                                        style={control.button}
                                        aria-label={`Confirm delete ${d.name}`}
                                        onClick={() => remove(d)}
                                    >
                                        {'Confirm delete'}
                                    </button>
                                    <button
                                        type='button'
                                        style={control.button}
                                        aria-label='Cancel delete'
                                        onClick={() => setConfirmFor('')}
                                    >
                                        {'Cancel'}
                                    </button>
                                </>
                            ) : (
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Delete ${d.name}`}
                                    onClick={() => setConfirmFor(d.id)}
                                >
                                    {icon('trash-can-outline')}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            ))}
            {dialogView()}
        </div>
    );
};

export default DepartmentsTab;
