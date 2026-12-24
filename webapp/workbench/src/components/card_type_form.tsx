// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {createCardType, putCardType} from '../client';
import {sp} from '../style_tokens';
import type {CardFieldKind, CardType, CardTypeInput} from '../types';

type Props = {
    teamId: string;
    cardType: CardType | null;
    onSaved: (saved: CardType) => void;
    onClose: () => void;
};

// key identifies a row in React; id is empty until the server has saved it.
type OptionRow = {key: number; id: string; label: string};
type FieldRow = {key: number; id: string; label: string; kind: CardFieldKind; hidden: boolean; options: OptionRow[]};
type StageRow = {key: number; id: string; name: string};

const KINDS: Array<[CardFieldKind, string]> = [
    ['text', 'Text'],
    ['number', 'Number'],
    ['date', 'Date'],
    ['choice', 'Choice'],
    ['yesno', 'Yes or no'],
    ['person', 'Person'],
    ['link', 'Link'],
];

const MAX_VISIBLE_FIELDS = 20;
const MAX_FIELDS = 40;
const MAX_OPTIONS = 30;
const MAX_STAGES = 20;

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 560, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    label: {fontSize: sp.fontSize12, fontWeight: 600, marginBottom: sp.space4},
    row: {display: 'flex', alignItems: 'center', gap: sp.space4, marginBottom: sp.space4},
    grow: {...control.input, flex: 1, minWidth: 0},
    options: {marginLeft: sp.space24, marginBottom: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    note: {color: sp.textSecondary, fontSize: sp.fontSize12, margin: `${sp.space8} 0`},
    footer: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

// A name for a row's buttons: its text, made distinct by position when it is empty, shared or could
// be read as an empty row's fallback (only digits, or the kind and digits).
export const rowName = (names: string[], i: number, kind: string) => {
    const name = names[i].trim();
    if (!name) {
        return `${kind} ${i + 1}`;
    }
    const ambiguous = new RegExp(`^(${kind} )?\\d+$`).test(name) || names.filter((n) => n.trim() === name).length > 1;
    return ambiguous ? `${name} (${kind} ${i + 1})` : name;
};

export function swap<T>(list: T[], i: number, j: number): T[] {
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    return next;
}

function problem(name: string, fields: FieldRow[], stages: StageRow[]): string {
    if (!name.trim()) {
        return 'Enter a name for the card type.';
    }
    if (fields.some((f) => !f.label.trim())) {
        return 'Every field needs a label.';
    }
    const choices = fields.filter((f) => f.kind === 'choice');
    const empty = choices.find((f) => f.options.length === 0);
    if (empty) {
        return `"${empty.label.trim()}" needs at least one option.`;
    }
    if (choices.some((f) => f.options.some((o) => !o.label.trim()))) {
        return 'Every option needs a label.';
    }
    if (stages.some((s) => !s.name.trim())) {
        return 'Every stage needs a name.';
    }
    return '';
}

const withId = (id: string) => (id ? {id} : {});

export default function CardTypeForm({teamId, cardType, onSaved, onClose}: Props) {
    const nextKey = useRef(0);
    const newKey = () => nextKey.current++;
    const [name, setName] = useState(cardType?.name ?? '');
    const [fields, setFields] = useState<FieldRow[]>(() => (cardType?.fields ?? []).map((f) => ({
        ...f,
        key: newKey(),
        options: f.options.map((o) => ({...o, key: newKey()})),
    })));
    const [stages, setStages] = useState<StageRow[]>(() => (cardType?.stages ?? []).map((s) => ({...s, key: newKey()})));
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const formRef = useRef<HTMLFormElement>(null);
    const nameRef = useRef<HTMLInputElement>(null);

    // Ids of the elements to try to focus after the next render, best first.
    const focusNext = useRef<string[]>([]);
    const uid = useRef(`card-type-form-${Math.random().toString(36).slice(2)}`).current;
    const elementId = (part: string) => `${uid}-${part}`;

    useEffect(() => {
        nameRef.current?.focus();
    }, []);

    useEffect(() => {
        if (focusNext.current.length === 0) {
            return;
        }
        const elements = focusNext.current.map((id) => formRef.current?.querySelector<HTMLButtonElement | HTMLInputElement>(`#${id}`));
        elements.find((el) => el && !el.disabled)?.focus();
        focusNext.current = [];
    });

    const visible = fields.filter((f) => !f.hidden).length;
    const fieldNames = fields.map((f) => f.label);
    const stageNames = stages.map((s) => s.name);

    const patchField = (key: number, patch: Partial<FieldRow>) => setFields((prev) => prev.map((f) => (f.key === key ? {...f, ...patch} : f)));

    // Keeps focus on the pressed arrow, or on the other one when the row reached an end.
    const focusMoved = (key: number, up: boolean) => {
        focusNext.current = [elementId(`${up ? 'up' : 'down'}-${key}`), elementId(`${up ? 'down' : 'up'}-${key}`)];
    };

    // Focuses the row that takes the removed one's place, else the one before, else the add button.
    const focusAfterRemove = (rows: Array<{key: number}>, i: number, addId: string) => {
        const neighbour = rows[i + 1] ?? rows[i - 1];
        focusNext.current = [elementId(neighbour ? `name-${neighbour.key}` : addId)];
    };

    const addField = () => {
        const key = newKey();
        focusNext.current = [elementId(`name-${key}`)];
        setFields((prev) => [...prev, {key, id: '', label: '', kind: 'text', hidden: false, options: []}]);
    };

    const addOption = (f: FieldRow) => {
        const key = newKey();
        focusNext.current = [elementId(`name-${key}`)];
        patchField(f.key, {options: [...f.options, {key, id: '', label: ''}]});
    };

    const addStage = () => {
        const key = newKey();
        focusNext.current = [elementId(`name-${key}`)];
        setStages((prev) => [...prev, {key, id: '', name: ''}]);
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current) {
            return;
        }
        const invalid = problem(name, fields, stages);
        setError(invalid);
        if (invalid) {
            return;
        }
        const input: CardTypeInput = {
            name,
            fields: fields.map((f) => ({
                ...withId(f.id),
                label: f.label,
                kind: f.kind,
                hidden: f.hidden,
                ...(f.kind === 'choice' ? {options: f.options.map((o) => ({...withId(o.id), label: o.label}))} : {}),
            })),
            stages: stages.map((s) => ({...withId(s.id), name: s.name})),
        };
        pendingRef.current = true;
        setPending(true);
        try {
            onSaved(await (cardType ? putCardType(cardType.id, {...input, version: cardType.version}) : createCardType(teamId, input)));
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            pendingRef.current = false;
            setPending(false);
        }
    };

    const button = (label: string, content: React.ReactNode, onClick: () => void, disabled = false, id?: string) => (
        <button
            type='button'
            id={id}
            style={control.button}
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
        >
            {content}
        </button>
    );

    return (
        <div style={styles.overlay}>
            <form
                ref={formRef}
                role='dialog'
                aria-modal='true'
                aria-labelledby={elementId('heading')}
                style={styles.dialog}
                onSubmit={submit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && !pending) {
                        onClose();
                    }
                }}
            >
                <h2
                    id={elementId('heading')}
                    style={styles.title}
                >
                    {cardType ? 'Edit card type' : 'New card type'}
                </h2>
                <div style={styles.field}>
                    <label
                        htmlFor={elementId('type-name')}
                        style={styles.label}
                    >
                        {'Name'}
                    </label>
                    <input
                        ref={nameRef}
                        id={elementId('type-name')}
                        type='text'
                        maxLength={64}
                        value={name}
                        style={control.input}
                        onChange={(e) => setName(e.target.value)}
                    />
                </div>

                <div style={styles.label}>{'Fields'}</div>
                {fields.map((f, i) => {
                    const fieldName = rowName(fieldNames, i, 'field');
                    const optionNames = f.options.map((o) => o.label);
                    return (
                        <div key={f.key}>
                            <div style={styles.row}>
                                <input
                                    id={elementId(`name-${f.key}`)}
                                    type='text'
                                    aria-label={`Field ${i + 1} label`}
                                    maxLength={64}
                                    value={f.label}
                                    style={styles.grow}
                                    onChange={(e) => patchField(f.key, {label: e.target.value})}
                                />
                                {f.id ? (
                                    <span style={styles.muted}>{KINDS.find(([k]) => k === f.kind)?.[1]}</span>
                                ) : (
                                    <select
                                        aria-label={`Field ${i + 1} kind`}
                                        value={f.kind}
                                        style={control.select}
                                        onChange={(e) => patchField(f.key, {kind: e.target.value as CardFieldKind})}
                                    >
                                        {KINDS.map(([value, text]) => (
                                            <option
                                                key={value}
                                                value={value}
                                            >
                                                {text}
                                            </option>
                                        ))}
                                    </select>
                                )}
                                {f.hidden && <span style={styles.muted}>{'Hidden'}</span>}
                                {button(`Move ${fieldName} up`, icon('chevron-up'), () => {
                                    focusMoved(f.key, true);
                                    setFields((prev) => swap(prev, i, i - 1));
                                }, i === 0, elementId(`up-${f.key}`))}
                                {button(`Move ${fieldName} down`, icon('chevron-down'), () => {
                                    focusMoved(f.key, false);
                                    setFields((prev) => swap(prev, i, i + 1));
                                }, i === fields.length - 1, elementId(`down-${f.key}`))}
                                {f.id ? button(
                                    `${f.hidden ? 'Show' : 'Hide'} ${fieldName}`,
                                    f.hidden ? 'Show' : 'Hide',
                                    () => patchField(f.key, {hidden: !f.hidden}),
                                    f.hidden && visible >= MAX_VISIBLE_FIELDS,
                                ) : button(`Remove ${fieldName}`, icon('close'), () => {
                                    focusAfterRemove(fields, i, 'add-field');
                                    setFields((prev) => prev.filter((x) => x.key !== f.key));
                                })}
                            </div>
                            {f.kind === 'choice' && (
                                <div style={styles.options}>
                                    {f.options.map((o, j) => (
                                        <div
                                            key={o.key}
                                            style={styles.row}
                                        >
                                            <input
                                                id={elementId(`name-${o.key}`)}
                                                type='text'
                                                aria-label={`Field ${i + 1} option ${j + 1}`}
                                                maxLength={64}
                                                value={o.label}
                                                style={styles.grow}
                                                onChange={(e) => patchField(f.key, {options: f.options.map((x) => (x.key === o.key ? {...x, label: e.target.value} : x))})}
                                            />
                                            {button(`Remove option ${rowName(optionNames, j, 'option')} from ${fieldName}`, icon('close'), () => {
                                                focusAfterRemove(f.options, j, `add-option-${f.key}`);
                                                patchField(f.key, {options: f.options.filter((x) => x.key !== o.key)});
                                            })}
                                        </div>
                                    ))}
                                    {button(
                                        `Add option to ${fieldName}`,
                                        <>{icon('plus')}{' Add option'}</>,
                                        () => addOption(f),
                                        f.options.length >= MAX_OPTIONS,
                                        elementId(`add-option-${f.key}`),
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
                <button
                    type='button'
                    id={elementId('add-field')}
                    style={control.button}
                    disabled={visible >= MAX_VISIBLE_FIELDS || fields.length >= MAX_FIELDS}
                    onClick={addField}
                >
                    {icon('plus')}{' Add field'}
                </button>

                <div style={{...styles.label, marginTop: sp.space16}}>{'Stages'}</div>
                {stages.map((s, i) => {
                    const stageName = rowName(stageNames, i, 'stage');
                    const prefix = stageName === `stage ${i + 1}` ? stageName : `stage ${stageName}`;
                    return (
                        <div
                            key={s.key}
                            style={styles.row}
                        >
                            <input
                                id={elementId(`name-${s.key}`)}
                                type='text'
                                aria-label={`Stage ${i + 1} name`}
                                maxLength={64}
                                value={s.name}
                                style={styles.grow}
                                onChange={(e) => setStages((prev) => prev.map((x) => (x.key === s.key ? {...x, name: e.target.value} : x)))}
                            />
                            {button(`Move ${prefix} up`, icon('chevron-up'), () => {
                                focusMoved(s.key, true);
                                setStages((prev) => swap(prev, i, i - 1));
                            }, i === 0, elementId(`up-${s.key}`))}
                            {button(`Move ${prefix} down`, icon('chevron-down'), () => {
                                focusMoved(s.key, false);
                                setStages((prev) => swap(prev, i, i + 1));
                            }, i === stages.length - 1, elementId(`down-${s.key}`))}
                            {button(`Remove ${prefix}`, icon('close'), () => {
                                focusAfterRemove(stages, i, 'add-stage');
                                setStages((prev) => prev.filter((x) => x.key !== s.key));
                            })}
                        </div>
                    );
                })}
                <button
                    type='button'
                    id={elementId('add-stage')}
                    style={control.button}
                    disabled={stages.length >= MAX_STAGES}
                    onClick={addStage}
                >
                    {icon('plus')}{' Add stage'}
                </button>
                <div style={styles.note}>{'People named in Person fields get an inbox notice when a card enters a stage.'}</div>

                <ErrorBanner message={error}/>
                <div style={styles.footer}>
                    <button
                        type='button'
                        style={control.button}
                        disabled={pending}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        style={control.buttonPrimary}
                        disabled={pending}
                    >
                        {cardType ? 'Save' : 'Create'}
                    </button>
                </div>
            </form>
        </div>
    );
}
