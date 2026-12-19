// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';
import Loading from './loading';
import {useCurrentTeamId} from './tracker_main';

import {addContact, editContact, loadContacts, removeContact, useContacts} from '../contacts_store';
import {sp} from '../style_tokens';
import type {Contact, ContactKind} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    searchInput: {...control.input, flex: 1, maxWidth: 360},
    table: {width: '100%', borderCollapse: 'collapse'},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, color: sp.textSecondary},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14, verticalAlign: 'middle'},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const TH = ['', 'Name', 'Organization', 'Title', 'Email', 'Phone', ''];

type Filter = 'all' | ContactKind;

const detailFields: FormField[] = [
    {key: 'title', label: 'Title', type: 'text', maxLength: 128},
    {key: 'email', label: 'Email', type: 'text', maxLength: 254},
    {key: 'phone', label: 'Phone', type: 'text', maxLength: 64},
    {key: 'location', label: 'Location', type: 'text', maxLength: 128},
    {key: 'notes', label: 'Notes', type: 'textarea', maxLength: 4000},
];

function ExternalContactsTab() {
    const teamId = useCurrentTeamId();
    const {contacts, loading} = useContacts();
    const [term, setTerm] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [dialog, setDialog] = useState<'new' | Contact | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');

    useEffect(() => {
        if (teamId) {
            loadContacts(teamId);
        }
    }, [teamId]);

    const orgs = contacts.filter((c) => c.kind === 'organization');
    const orgName = (id: string) => orgs.find((o) => o.id === id)?.name ?? '';
    const orgField = (): FormField => ({key: 'organization_id', label: 'Organization', type: 'select', options: [{value: '', label: 'None'}, ...orgs.map((o) => ({value: o.id, label: o.name}))]});

    const needle = term.trim().toLowerCase();
    const rows = contacts.
        filter((c) => filter === 'all' || c.kind === filter).
        filter((c) => !needle || [c.name, orgName(c.organization_id), c.title, c.email].some((s) => s.toLowerCase().includes(needle)));

    const remove = async (c: Contact) => {
        setError('');
        try {
            await removeContact(c.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        setConfirmFor('');
    };

    const renderDialog = () => {
        if (!dialog) {
            return null;
        }
        if (dialog === 'new') {
            const fields: FormField[] = [
                {key: 'kind', label: 'Kind', type: 'select', required: true, options: [{value: 'person', label: 'Person'}, {value: 'organization', label: 'Organization'}]},
                {key: 'name', label: 'Name', type: 'text', required: true, maxLength: 255},
                orgField(),
                ...detailFields,
            ];
            return (
                <FormDialog
                    title='New contact'
                    fields={fields}
                    initial={{kind: 'person'}}
                    submitLabel='Create'
                    onSubmit={(v) => addContact({kind: v.kind as ContactKind, name: v.name, organization_id: v.kind === 'person' ? v.organization_id : '', title: v.title, email: v.email, phone: v.phone, location: v.location, notes: v.notes})}
                    onClose={() => setDialog(null)}
                />
            );
        }
        const c = dialog;
        const fields: FormField[] = [
            {key: 'name', label: 'Name', type: 'text', required: true, maxLength: 255},
            ...(c.kind === 'person' ? [orgField()] : []),
            ...detailFields,
        ];
        return (
            <FormDialog
                title={`Edit ${c.name}`}
                fields={fields}
                initial={{name: c.name, organization_id: c.organization_id, title: c.title, email: c.email, phone: c.phone, location: c.location, notes: c.notes}}
                submitLabel='Save'
                onSubmit={(v) => editContact(c.id, {name: v.name, ...(c.kind === 'person' ? {organization_id: v.organization_id} : {}), title: v.title, email: v.email, phone: v.phone, location: v.location, notes: v.notes})}
                onClose={() => setDialog(null)}
            />
        );
    };

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                {icon('magnify')}
                <input
                    type='search'
                    style={styles.searchInput}
                    aria-label='Search contacts'
                    placeholder='Search contacts'
                    value={term}
                    onChange={(e) => setTerm(e.target.value)}
                />
                <select
                    style={control.select}
                    aria-label='Kind'
                    value={filter}
                    onChange={(e) => setFilter(e.target.value as Filter)}
                >
                    <option value='all'>{'All'}</option>
                    <option value='person'>{'People'}</option>
                    <option value='organization'>{'Organizations'}</option>
                </select>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {loading && contacts.length === 0 && <Loading style={styles.muted}/>}
            {!(loading && contacts.length === 0) && rows.length === 0 && <div style={styles.muted}>{contacts.length === 0 ? 'No contacts yet.' : 'No contacts found.'}</div>}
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
                        {rows.map((c) => (
                            <tr key={c.id}>
                                <td style={styles.td}>{icon(c.kind === 'organization' ? 'office-building-outline' : 'account-outline')}</td>
                                <td style={styles.td}>{c.name}</td>
                                <td style={styles.td}>{orgName(c.organization_id)}</td>
                                <td style={styles.td}>{c.title}</td>
                                <td style={styles.td}>{c.email && <a href={`mailto:${c.email}`}>{c.email}</a>}</td>
                                <td style={styles.td}>{c.phone}</td>
                                <td style={styles.td}>
                                    <div style={styles.actions}>
                                        <button
                                            type='button'
                                            style={control.button}
                                            aria-label={`Edit ${c.name}`}
                                            onClick={() => setDialog(c)}
                                        >
                                            {icon('pencil-outline')}
                                        </button>
                                        {confirmFor === c.id ? (
                                            <>
                                                <span>{`Delete "${c.name}"?`}</span>
                                                <button
                                                    type='button'
                                                    style={control.button}
                                                    aria-label={`Confirm delete ${c.name}`}
                                                    onClick={() => remove(c)}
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
                                                aria-label={`Delete ${c.name}`}
                                                onClick={() => setConfirmFor(c.id)}
                                            >
                                                {icon('trash-can-outline')}
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {renderDialog()}
        </div>
    );
}

export default ExternalContactsTab;
