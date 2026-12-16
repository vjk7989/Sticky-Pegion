// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useId, useRef, useState} from 'react';

import {control} from './controls';

import {autocompleteUsers} from '../client';
import {buildRrule, builtRrule, diff, makeModel, parseDate, parseRrule, readRange, validate, weekdayOf} from '../event_form';
import type {Form, FormInput} from '../event_form';
import {sp} from '../style_tokens';
import type {AutocompleteUser, EventPatch, NewEvent} from '../types';

export {buildRrule, parseRrule};
export type {Freq, RepeatRule} from '../event_form';

export type EventSave = NewEvent | {id: string; patch: EventPatch};

type Props = FormInput & {
    mode: 'create' | 'edit';
    teamId: string;
    onSave: (data: EventSave, calendarId: string) => Promise<unknown>;
    onDelete?: (scope: 'series' | 'occurrence') => Promise<unknown>;
    onClose: () => void;
    readOnly?: boolean;
};

const MAX_PARTICIPANTS = 50;
const SEARCH_DEBOUNCE_MS = 250;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ---- component ----

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 520, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    row: {display: 'flex', gap: sp.space8, alignItems: 'center', flexWrap: 'wrap', marginBottom: sp.space12},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    input: {...control.input},
    select: {...control.select},
    textarea: {...control.input, height: 'auto', padding: `${sp.space6} ${sp.space8}`, minHeight: 64},
    checkbox: {margin: 0},
    destructive: {...control.button, color: sp.errorText},
    secondary: {...control.button},
    primary: {...control.buttonPrimary},
    icon: {...control.button, border: 'none', background: 'transparent', padding: `0 ${sp.space4}`, height: 'auto'},
    error: {color: sp.errorText, fontSize: sp.fontSize12},
    note: {fontSize: sp.fontSize12, opacity: 0.8, marginBottom: sp.space12},
    chips: {display: 'flex', gap: sp.space4, flexWrap: 'wrap', marginBottom: sp.space4},
    chip: {display: 'inline-flex', gap: sp.space4, alignItems: 'center', padding: `0 ${sp.space6}`, borderRadius: 10, background: sp.divider},
    list: {listStyle: 'none', margin: 0, padding: 0},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16, flexWrap: 'wrap'},
} satisfies Record<string, React.CSSProperties>;

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const personLabel = (u: AutocompleteUser) => {
    const name = `${u.first_name} ${u.last_name}`.trim();
    return name ? `@${u.username} (${name})` : `@${u.username}`;
};

type LabeledInputProps = {id: string; label: string; type: string; value: string | number; disabled: boolean; width?: number; onChange: (value: string) => void};

const LabeledInput = ({id, label, type, value, disabled, width, onChange}: LabeledInputProps) => (
    <>
        <label htmlFor={id}>{label}</label>
        <input
            id={id}
            type={type}
            style={width ? {...styles.input, width} : styles.input}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
        />
    </>
);

const EventDialog = (props: Props) => {
    const {mode, teamId, tz, calendars, onSave, onDelete, onClose} = props;
    const readOnly = Boolean(props.readOnly);
    const editing = mode === 'edit' && 'event' in props.initial ? props.initial.event : undefined;
    const [model] = useState(() => makeModel(props));
    const [initialForm] = useState(model.form);
    const [form, setForm] = useState(model.form);
    const [touched, setTouched] = useState(false);
    const [saving, setSaving] = useState(false);
    const [serverError, setServerError] = useState('');
    const [term, setTerm] = useState('');
    const [found, setFound] = useState<AutocompleteUser[]>([]);
    const uid = useId();
    const id = (name: string) => `${uid}-${name}`;
    const titleRef = useRef<HTMLInputElement>(null);
    const dialogRef = useRef<HTMLFormElement>(null);
    const mounted = useRef(true);
    const savingRef = useRef(false);
    const weekdaysTouched = useRef(model.form.repeat !== 'none'); // an existing rule keeps its days; a new one follows the start date
    const closeRef = useRef<HTMLButtonElement>(null);
    const searchId = useRef(0);

    const set = (patch: Partial<Form>) => setForm((f) => ({...f, ...patch}));

    // Focus starts in the title; closing returns it to whoever opened the dialog.
    useEffect(() => {
        const opener = document.activeElement as HTMLElement | null;
        mounted.current = true;
        (readOnly ? closeRef : titleRef).current?.focus();
        return () => {
            mounted.current = false;
            opener?.focus?.();
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Debounced participant search; a response that is no longer the latest request is dropped.
    useEffect(() => {
        const q = term.trim();
        searchId.current += 1;
        const mine = searchId.current;
        if (q === '') {
            setFound([]);
            return undefined;
        }
        const t = setTimeout(() => {
            autocompleteUsers(teamId, q).then((users) => {
                if (mine === searchId.current && mounted.current) {
                    setFound(users);
                }
            }, () => {
                if (mine === searchId.current && mounted.current) {
                    setFound([]);
                }
            });
        }, SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(t);
    }, [term, teamId]);

    const errors = validate(form, tz, calendars.length > 0 || mode === 'edit', model.unsupported !== undefined);
    const valid = Object.keys(errors).length === 0;
    const patch = editing ? diff(form, initialForm, editing, tz, model) : undefined;
    const changed = patch === undefined || Object.keys(patch).length > 0;
    const recurring = Boolean(editing && editing.rrule !== '');
    const canSave = !readOnly && !saving && valid && changed;

    const run = async (action: () => Promise<unknown>) => {
        if (savingRef.current) {
            return;
        }
        savingRef.current = true;
        setSaving(true);
        setServerError('');
        try {
            await action();
            if (mounted.current) {
                onClose();
            }
        } catch (err) {
            if (mounted.current) {
                setServerError(err instanceof Error ? err.message : 'Could not save the event.');
            }
        } finally {
            savingRef.current = false;
            if (mounted.current) {
                setSaving(false);
            }
        }
    };

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        setTouched(true);
        if (!canSave) {
            return;
        }
        if (editing && patch) {
            run(() => onSave({id: editing.id, patch}, editing.calendar_id));
            return;
        }
        const range = readRange(form, tz);
        if (typeof range === 'string') {
            return;
        }
        const data: NewEvent = {title: form.title.trim(), start_at: range.start, end_at: range.end, all_day: form.allDay, tz};
        if (form.description !== '') {
            data.description = form.description;
        }
        if (form.location !== '') {
            data.location = form.location;
        }
        const rrule = builtRrule(form, tz, model.untilOrig);
        if (rrule !== '') {
            data.rrule = rrule;
        }
        if (form.participants.length > 0) {
            data.participant_ids = form.participants.map((p) => p.id);
        }
        run(() => onSave(data, form.calendarId));
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
            return;
        }
        if (e.key === 'Tab' && dialogRef.current) {
            const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first?.focus();
            }
        }
    };

    const addParticipant = (u: AutocompleteUser) => {
        if (form.participants.length >= MAX_PARTICIPANTS || form.participants.some((p) => p.id === u.id)) {
            return;
        }
        set({participants: [...form.participants, {id: u.id, label: `@${u.username}`}]});
        setTerm('');
    };

    const atMax = form.participants.length >= MAX_PARTICIPANTS;
    const disabled = readOnly || saving;
    const shown = found.filter((u) => !form.participants.some((p) => p.id === u.id));
    let heading = mode === 'create' ? 'New event' : 'Edit event';
    if (readOnly) {
        heading = 'Event';
    }

    return (
        <div
            role='presentation'
            style={styles.overlay}
            onKeyDown={onKeyDown}
        >
            <form
                ref={dialogRef}
                role='dialog'
                aria-modal='true'
                aria-labelledby={id('heading')}
                style={styles.dialog}
                onSubmit={submit}
                noValidate={true}
            >
                <h3
                    id={id('heading')}
                    style={styles.title}
                >
                    {heading}
                </h3>
                <div style={styles.field}>
                    <label htmlFor={id('title')}>{'Title'}</label>
                    <input
                        id={id('title')}
                        ref={titleRef}
                        style={styles.input}
                        value={form.title}
                        disabled={disabled}
                        onChange={(e) => {
                            setTouched(true);
                            set({title: e.target.value});
                        }}
                    />
                    {errors.title && touched && <span style={styles.error}>{errors.title}</span>}
                </div>
                <div style={styles.field}>
                    <label htmlFor={id('calendar')}>{'Calendar'}</label>
                    <select
                        id={id('calendar')}
                        style={styles.select}
                        value={form.calendarId}
                        disabled={disabled || mode === 'edit'}
                        onChange={(e) => set({calendarId: e.target.value})}
                    >
                        {calendars.map((c) => (
                            <option
                                key={c.id}
                                value={c.id}
                            >
                                {c.name}
                            </option>
                        ))}
                        {form.calendarId !== '' && !calendars.some((c) => c.id === form.calendarId) && (
                            <option value={form.calendarId}>{form.calendarId}</option>
                        )}
                    </select>
                    {errors.calendar && <span style={styles.error}>{errors.calendar}</span>}
                </div>
                <div style={styles.row}>
                    <input
                        id={id('allday')}
                        style={styles.checkbox}
                        type='checkbox'
                        checked={form.allDay}
                        disabled={disabled}
                        onChange={(e) => set({allDay: e.target.checked})}
                    />
                    <label htmlFor={id('allday')}>{'All day'}</label>
                </div>
                {recurring && !readOnly && <div style={styles.note}>{'This is a repeating event: changes apply to the whole series.'}</div>}
                <div style={styles.row}>
                    <LabeledInput
                        id={id('sd')}
                        label='Start date'
                        type='date'
                        value={form.startDate}
                        disabled={disabled}
                        onChange={(startDate) => set({startDate, ...(weekdaysTouched.current || !parseDate(startDate) ? {} : {weekdays: [weekdayOf(startDate)]})})}
                    />
                    {!form.allDay && (
                        <LabeledInput
                            id={id('st')}
                            label='Start time'
                            type='time'
                            value={form.startTime}
                            disabled={disabled}
                            onChange={(startTime) => set({startTime})}
                        />
                    )}
                </div>
                <div style={styles.row}>
                    <LabeledInput
                        id={id('ed')}
                        label='End date'
                        type='date'
                        value={form.endDate}
                        disabled={disabled}
                        onChange={(endDate) => set({endDate})}
                    />
                    {!form.allDay && (
                        <LabeledInput
                            id={id('et')}
                            label='End time'
                            type='time'
                            value={form.endTime}
                            disabled={disabled}
                            onChange={(endTime) => set({endTime})}
                        />
                    )}
                </div>
                {errors.time && <div style={{...styles.error, marginBottom: sp.space12}}>{errors.time}</div>}
                {model.unsupported === undefined ? (
                    <>
                        <div style={styles.row}>
                            <label htmlFor={id('repeat')}>{'Repeat'}</label>
                            <select
                                id={id('repeat')}
                                style={styles.select}
                                value={form.repeat}
                                disabled={disabled}
                                onChange={(e) => set({repeat: e.target.value as Form['repeat']})}
                            >
                                <option value='none'>{'None'}</option>
                                <option value='DAILY'>{'Daily'}</option>
                                <option value='WEEKLY'>{'Weekly'}</option>
                                <option value='MONTHLY'>{'Monthly'}</option>
                            </select>
                            {form.repeat !== 'none' && (
                                <>
                                    <LabeledInput
                                        id={id('interval')}
                                        label='Every'
                                        type='number'
                                        width={64}
                                        value={form.interval}
                                        disabled={disabled}
                                        onChange={(v) => set({interval: Number(v)})}
                                    />
                                </>
                            )}
                        </div>
                        {form.repeat === 'WEEKLY' && (
                            <div
                                style={styles.row}
                                role='group'
                                aria-label='Repeat on'
                            >
                                {WEEKDAYS.map((w, i) => (
                                    <label key={w}>
                                        <input
                                            type='checkbox'
                                            style={styles.checkbox}
                                            checked={form.weekdays.includes(i)}
                                            disabled={disabled}
                                            onChange={(e) => {
                                                weekdaysTouched.current = true;
                                                set({weekdays: e.target.checked ? [...form.weekdays, i] : form.weekdays.filter((d) => d !== i)});
                                            }}
                                        />
                                        {w}
                                    </label>
                                ))}
                            </div>
                        )}
                        {form.repeat !== 'none' && (
                            <div style={styles.row}>
                                <label htmlFor={id('ends')}>{'Ends'}</label>
                                <select
                                    id={id('ends')}
                                    style={styles.select}
                                    value={form.ends}
                                    disabled={disabled}
                                    onChange={(e) => set({ends: e.target.value as Form['ends']})}
                                >
                                    <option value='never'>{'Never'}</option>
                                    <option value='until'>{'On date'}</option>
                                    <option value='count'>{'After'}</option>
                                </select>
                                {form.ends === 'until' && (
                                    <>
                                        <LabeledInput
                                            id={id('until')}
                                            label='Repeat until'
                                            type='date'
                                            value={form.untilDate}
                                            disabled={disabled}
                                            onChange={(untilDate) => set({untilDate})}
                                        />
                                    </>
                                )}
                                {form.ends === 'count' && (
                                    <>
                                        <LabeledInput
                                            id={id('count')}
                                            label='Occurrences'
                                            type='number'
                                            width={72}
                                            value={form.count}
                                            disabled={disabled}
                                            onChange={(v) => set({count: Number(v)})}
                                        />
                                    </>
                                )}
                            </div>
                        )}
                        {errors.repeat && <div style={{...styles.error, marginBottom: sp.space12}}>{errors.repeat}</div>}
                    </>
                ) : (
                    <div style={styles.note}>{`Repeats: ${model.unsupported} (this rule cannot be edited here and is kept as it is)`}</div>
                )}
                <div style={styles.field}>
                    <label htmlFor={id('location')}>{'Location'}</label>
                    <input
                        id={id('location')}
                        style={styles.input}
                        value={form.location}
                        disabled={disabled}
                        onChange={(e) => set({location: e.target.value})}
                    />
                    {errors.location && <span style={styles.error}>{errors.location}</span>}
                </div>
                <div style={styles.field}>
                    <label htmlFor={id('description')}>{'Description'}</label>
                    <textarea
                        id={id('description')}
                        style={styles.textarea}
                        value={form.description}
                        disabled={disabled}
                        onChange={(e) => set({description: e.target.value})}
                    />
                    {errors.description && <span style={styles.error}>{errors.description}</span>}
                </div>
                <div style={styles.field}>
                    <label htmlFor={id('participants')}>{'Participants'}</label>
                    <ul style={{...styles.list, ...styles.chips}}>
                        {form.participants.map((p) => (
                            <li
                                key={p.id}
                                style={styles.chip}
                            >
                                <span>{p.label}</span>
                                {!readOnly && (
                                    <button
                                        type='button'
                                        aria-label={`Remove ${p.label}`}
                                        style={styles.icon}
                                        disabled={saving}
                                        onClick={() => set({participants: form.participants.filter((q) => q.id !== p.id)})}
                                    >
                                        {'×'}
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                    {!readOnly && (
                        <>
                            <input
                                id={id('participants')}
                                style={styles.input}
                                value={term}
                                placeholder='Search people'
                                disabled={saving || atMax}
                                onChange={(e) => setTerm(e.target.value)}
                            />
                            {atMax && <span style={styles.error}>{`At most ${MAX_PARTICIPANTS} participants.`}</span>}
                            {shown.length > 0 && (
                                <ul style={styles.list}>
                                    {shown.map((u) => (
                                        <li key={u.id}>
                                            <button
                                                type='button'
                                                style={styles.secondary}
                                                onClick={() => addParticipant(u)}
                                            >
                                                {personLabel(u)}
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </>
                    )}
                </div>
                {serverError && (
                    <div
                        role='alert'
                        style={styles.error}
                    >
                        {serverError}
                    </div>
                )}
                <div style={styles.actions}>
                    {editing && onDelete && !readOnly && recurring && (
                        <>
                            <button
                                type='button'
                                disabled={saving}
                                style={styles.destructive}
                                onClick={() => run(() => onDelete('occurrence'))}
                            >
                                {'Delete this occurrence'}
                            </button>
                            <button
                                type='button'
                                disabled={saving}
                                style={styles.destructive}
                                onClick={() => run(() => onDelete('series'))}
                            >
                                {'Delete all events'}
                            </button>
                        </>
                    )}
                    {editing && onDelete && !readOnly && !recurring && (
                        <button
                            type='button'
                            disabled={saving}
                            style={styles.destructive}
                            onClick={() => run(() => onDelete('series'))}
                        >
                            {'Delete'}
                        </button>
                    )}
                    <button
                        style={styles.secondary}
                        ref={closeRef}
                        type='button'
                        onClick={onClose}
                    >
                        {readOnly ? 'Close' : 'Cancel'}
                    </button>
                    {!readOnly && (
                        <button
                            type='submit'
                            style={styles.primary}
                            disabled={!canSave}
                        >
                            {mode === 'create' ? 'Create event' : 'Save'}
                        </button>
                    )}
                </div>
            </form>
        </div>
    );
};

export default EventDialog;
