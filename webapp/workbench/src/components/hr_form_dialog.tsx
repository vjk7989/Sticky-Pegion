// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';

import {sp} from '../style_tokens';

export type FormField = {
    key: string;
    label: string;
    type: 'text' | 'date' | 'textarea' | 'select';
    options?: Array<{value: string; label: string}>;
    required?: boolean;
    disabled?: boolean;
    maxLength?: number;
};

type Props = {
    title: string;
    fields: FormField[];
    initial: Record<string, string>;
    submitLabel: string;
    onSubmit: (v: Record<string, string>) => Promise<void>;
    onClose: () => void;
    extraActions?: React.ReactNode;
};

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 420, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    label: {fontSize: sp.fontSize12, fontWeight: 600},
    wide: {...control.input, width: '100%'},
    area: {...control.input, width: '100%', height: 'auto', minHeight: 80, padding: sp.space8, whiteSpace: 'pre-wrap'},
    error: {color: sp.errorText, fontSize: sp.fontSize12, marginTop: sp.space8},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

export function ErrorBanner({message}: {message: string}) {
    if (!message) {
        return null;
    }
    return (
        <div
            role='alert'
            style={styles.error}
        >
            {message}
        </div>
    );
}

export function FormDialog({title, fields, initial, submitLabel, onSubmit, onClose, extraActions}: Props) {
    const [values, setValues] = useState<Record<string, string>>(() => {
        const v: Record<string, string> = {};
        for (const f of fields) {
            v[f.key] = initial[f.key] ?? '';
        }
        return v;
    });
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const uid = useRef(`hr-form-${Math.random().toString(36).slice(2)}`).current;

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    const blank = fields.some((f) => f.required && !(values[f.key] ?? '').trim());

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || blank) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await onSubmit(values);
            onClose();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            pendingRef.current = false;
            setPending(false);
        }
    };

    const set = (key: string, v: string) => setValues((prev) => ({...prev, [key]: v}));

    return (
        <div style={styles.overlay}>
            <form
                role='dialog'
                aria-modal='true'
                aria-labelledby={`${uid}--heading`}
                style={styles.dialog}
                onSubmit={submit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && !pending) {
                        onClose();
                    }
                }}
            >
                <h2
                    id={`${uid}--heading`}
                    style={styles.title}
                >
                    {title}
                </h2>
                {fields.map((f) => {
                    const id = `${uid}-${f.key}`;
                    const common = {
                        id,
                        value: values[f.key],
                        disabled: f.disabled,
                        required: f.required,
                        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set(f.key, e.target.value),
                    };
                    return (
                        <div
                            key={f.key}
                            style={styles.field}
                        >
                            <label
                                htmlFor={id}
                                style={styles.label}
                            >
                                {f.label}
                            </label>
                            {f.type === 'textarea' && (
                                <textarea
                                    {...common}
                                    maxLength={f.maxLength}
                                    style={styles.area}
                                />
                            )}
                            {f.type === 'select' && (
                                <select
                                    {...common}
                                    style={styles.wide}
                                >
                                    {(f.options ?? []).map((o) => (
                                        <option
                                            key={o.value}
                                            value={o.value}
                                        >
                                            {o.label}
                                        </option>
                                    ))}
                                </select>
                            )}
                            {(f.type === 'text' || f.type === 'date') && (
                                <input
                                    {...common}
                                    type={f.type}
                                    maxLength={f.maxLength}
                                    style={styles.wide}
                                />
                            )}
                        </div>
                    );
                })}
                <ErrorBanner message={error}/>
                <div style={styles.actions}>
                    {extraActions}
                    <button
                        type='button'
                        ref={cancelRef}
                        style={control.button}
                        disabled={pending}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        style={control.buttonPrimary}
                        disabled={pending || blank}
                    >
                        {submitLabel}
                    </button>
                </div>
            </form>
        </div>
    );
}
