// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {createProject} from '../client';
import type {Project} from '../types';

type Props = {
    teamId: string;
    onCreated: (project: Project) => void;
    onClose: () => void;
};

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0, 0, 0, 0.5)'},
    dialog: {width: 420, padding: 24, borderRadius: 8, background: 'var(--center-channel-bg)', color: 'var(--center-channel-color)', boxShadow: '0 8px 32px rgba(0, 0, 0, 0.3)'},
    field: {display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12},
    input: {padding: '6px 8px', borderRadius: 4, border: '1px solid var(--center-channel-color)', background: 'transparent', color: 'inherit'},
    error: {color: 'var(--error-text)', fontSize: 12},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16},
} satisfies Record<string, React.CSSProperties>;

const IDENTIFIER_RE = /^[A-Z]{2,5}$/;

export function validate(identifier: string, name: string): {identifier?: string; name?: string} {
    const errors: {identifier?: string; name?: string} = {};
    if (!IDENTIFIER_RE.test(identifier)) {
        errors.identifier = 'Identifier must be 2-5 letters (A-Z).';
    }
    const trimmed = name.trim();
    if (trimmed === '') {
        errors.name = 'Name is required.';
    } else if (Array.from(trimmed).length > 128) {
        errors.name = 'Name must be at most 128 characters.';
    }
    return errors;
}

const CreateProjectModal = ({teamId, onCreated, onClose}: Props) => {
    const [identifier, setIdentifier] = useState('');
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [errors, setErrors] = useState<{identifier?: string; name?: string}>({});
    const [serverError, setServerError] = useState('');
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const identifierRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        identifierRef.current?.focus();
    }, []);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busyRef.current || !teamId) {
            return;
        }
        const found = validate(identifier, name);
        setErrors(found);
        setServerError('');
        if (found.identifier || found.name) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        try {
            const project = await createProject(teamId, {identifier, name: name.trim(), description});
            onCreated(project);
        } catch (err) {
            setServerError(err instanceof Error ? err.message : 'Could not create the project.');
            busyRef.current = false;
            setBusy(false);
        }
    };

    return (
        <div style={styles.overlay}>
            <form
                role='dialog'
                aria-modal='true'
                aria-label='New project'
                style={styles.dialog}
                onSubmit={submit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        onClose();
                    }
                }}
                noValidate={true}
            >
                <h3>{'New project'}</h3>
                <label style={styles.field}>
                    {'Identifier'}
                    <input
                        style={styles.input}
                        ref={identifierRef}
                        value={identifier}
                        maxLength={5}
                        onChange={(e) => setIdentifier(e.target.value.replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 5))}
                    />
                    {errors.identifier && <span style={styles.error}>{errors.identifier}</span>}
                </label>
                <label style={styles.field}>
                    {'Name'}
                    <input
                        style={styles.input}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                    />
                    {errors.name && <span style={styles.error}>{errors.name}</span>}
                </label>
                <label style={styles.field}>
                    {'Description'}
                    <textarea
                        style={styles.input}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                    />
                </label>
                {serverError && (
                    <div
                        role='alert'
                        style={styles.error}
                    >
                        {serverError}
                    </div>
                )}
                <div style={styles.actions}>
                    <button
                        type='button'
                        onClick={onClose}
                        disabled={busy}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        disabled={busy}
                    >
                        {'Create project'}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default CreateProjectModal;
