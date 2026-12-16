// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';

import {createProject} from '../client';
import {sp} from '../style_tokens';
import type {Project} from '../types';

type Props = {
    teamId: string;
    onCreated: (project: Project) => void;
    onClose: () => void;
};

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    input: {...control.input},
    textarea: {...control.input, height: 'auto', padding: `${sp.space6} ${sp.space8}`, minHeight: 64},
    cancel: {...control.button},
    submit: {...control.buttonPrimary},
    error: {color: sp.errorText, fontSize: sp.fontSize12},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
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
                <h3 style={styles.title}>{'New project'}</h3>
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
                        style={styles.textarea}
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
                        style={styles.cancel}
                        onClick={onClose}
                        disabled={busy}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        style={styles.submit}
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
