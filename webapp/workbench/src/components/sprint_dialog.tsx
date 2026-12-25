// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import {useHostSelector} from './tracker_main';

import {changeSprintLength, turnOffSprints, turnOnSprints} from '../client';
import {currentSprint, nextSprint, sprintDates, sprintName} from '../sprints';
import {loadProjectMeta} from '../store';
import {sp} from '../style_tokens';
import type {ProjectSprints, Sprint} from '../types';
import {addCivilDays, userTimezone, zonedParts} from '../tz';

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 480, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    body: {margin: `0 0 ${sp.space12}`},
    row: {display: 'flex', gap: sp.space8, marginBottom: sp.space8},
    name: {fontWeight: 600},
    dates: {flex: 1, minWidth: 0},
    fieldset: {border: 'none', padding: 0, margin: `0 0 ${sp.space12}`, minWidth: 0},
    field: {display: 'block', marginBottom: sp.space12},
    input: {...control.input, display: 'block', width: '100%', marginTop: sp.space4},
    actions: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const DEFAULT_WEEKS = 2;

type Props = {projectId: string; sprints: ProjectSprints | undefined; isTeamAdmin: boolean};

const civil = (c: {y: number; m: number; d: number}) => `${c.y}-${String(c.m).padStart(2, '0')}-${String(c.d).padStart(2, '0')}`;

function SprintDialog({projectId, sprints, isTeamAdmin, onClose}: Props & {onClose: () => void}) {
    const tz = useHostSelector((s) => userTimezone(s as Parameters<typeof userTimezone>[0]));
    const now = Date.now();
    const nowParts = zonedParts(now, tz);
    const today = civil(nowParts);
    const lastDay = civil(addCivilDays(nowParts.y, nowParts.m, nowParts.d, 28));
    const [picked, setPicked] = useState<number | null>(null); // the chosen length; null leaves it as it is
    const [firstDay, setFirstDay] = useState(today);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const aliveRef = useRef(true);
    const closeRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    const openedDay = useRef(today);

    // The list and board views load the project detail; opened from another view, the dialog does.
    useEffect(() => {
        if (!sprints) {
            loadProjectMeta(projectId).catch((err: Error) => setError(err.message));
        }
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        aliveRef.current = true;
        closeRef.current?.focus();
        return () => {
            aliveRef.current = false;
        };
    }, []);

    const settings = sprints?.settings;
    const savedWeeks = settings ? settings.length_weeks : DEFAULT_WEEKS;
    const weeks = picked ?? savedWeeks;
    const dirty = weeks !== savedWeeks || (!settings && firstDay !== openedDay.current);
    const current = currentSprint(sprints?.items ?? [], now);
    const next = nextSprint(sprints?.items ?? [], now);
    const items = [...sprints?.items ?? []].sort((a, b) => b.number - a.number);
    const state = (s: Sprint) => (s.closed_at && 'Closed') || (s.id === current?.id && 'Current') || (s.id === next?.id ? 'Next' : 'Planned');

    // A half-typed date reads as ''.
    const validDay = firstDay >= today && firstDay <= lastDay;

    // One write at a time; the choices stay when the server refuses.
    const run = async (write: () => Promise<void>) => {
        if (pendingRef.current) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');

        // The pressed button is about to be disabled or gone; keep Escape working.
        dialogRef.current?.focus();
        try {
            await write();

            // The sprints_changed event does this too, but there may be no socket.
            // The write is done, so a failed reread is not an error to show.
            await loadProjectMeta(projectId).catch((err) => console.warn('workbench: reloading sprints failed', err)); // eslint-disable-line no-console
            if (aliveRef.current) {
                setPicked(null);
                setFirstDay(openedDay.current);
            }
        } catch (err) {
            if (aliveRef.current) {
                setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            }
        }
        pendingRef.current = false;
        if (aliveRef.current) {
            setPending(false);
        }
    };

    const turnOn = (e: React.FormEvent) => {
        e.preventDefault();
        if (validDay) {
            run(() => turnOnSprints(projectId, {length_weeks: weeks, first_day: firstDay, timezone: tz}));
        }
    };

    const changeLength = (e: React.FormEvent) => {
        e.preventDefault();
        if (weeks !== savedWeeks) {
            run(() => changeSprintLength(projectId, {length_weeks: weeks}));
        }
    };

    const turnOff = () => {
        // eslint-disable-next-line no-alert
        if (pendingRef.current || !window.confirm('Turn off sprints? The current sprint ends now, unfinished issues leave their sprint, finished ones keep it.')) {
            return;
        }
        run(() => turnOffSprints(projectId));
    };

    const length = (
        <label style={styles.field}>
            {'Length'}
            <select
                style={styles.input}
                value={weeks}
                onChange={(e) => setPicked(Number(e.target.value))}
            >
                {[1, 2, 3, 4].map((n) => (
                    <option
                        key={n}
                        value={n}
                    >
                        {n === 1 ? '1 week' : `${n} weeks`}
                    </option>
                ))}
            </select>
        </label>
    );

    return (
        <div style={styles.overlay}>
            <div // eslint-disable-line jsx-a11y/no-noninteractive-element-interactions
                ref={dialogRef}
                tabIndex={-1}
                role='dialog'
                aria-modal='true'
                aria-label='Sprints'
                style={styles.dialog}
                onKeyDown={(e) => {
                    if (e.key !== 'Escape') {
                        return;
                    }

                    // The issue panel behind listens on the document and would close.
                    e.stopPropagation();
                    if (!pendingRef.current && !dirty) {
                        onClose();
                    }
                }}
            >
                <h2 style={styles.title}>{'Sprints'}</h2>
                {!sprints && <p style={styles.body}>{'Loading...'}</p>}
                {sprints && !settings && !isTeamAdmin && <p style={styles.body}>{'Sprints are off for this project.'}</p>}
                {sprints && !settings && isTeamAdmin && (
                    <form onSubmit={turnOn}>
                        <fieldset
                            style={styles.fieldset}
                            disabled={pending}
                        >
                            {length}
                            <label style={styles.field}>
                                {'First day'}
                                <input
                                    type='date'
                                    min={today}
                                    max={lastDay}
                                    style={styles.input}
                                    value={firstDay}
                                    onChange={(e) => setFirstDay(e.target.value)}
                                />
                            </label>
                            <p style={styles.body}>{`Time zone: ${tz}`}</p>
                            <button
                                type='submit'
                                style={control.buttonPrimary}
                                disabled={!validDay}
                            >
                                {'Turn on sprints'}
                            </button>
                        </fieldset>
                    </form>
                )}
                {settings && isTeamAdmin && (
                    <form onSubmit={changeLength}>
                        <fieldset
                            style={styles.fieldset}
                            disabled={pending}
                        >
                            {length}
                            <p style={styles.body}>{'The current sprint keeps its end date.'}</p>
                            <div style={styles.row}>
                                <button
                                    type='submit'
                                    style={control.buttonPrimary}
                                    disabled={weeks === savedWeeks}
                                >
                                    {'Change length'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    onClick={turnOff}
                                >
                                    {'Turn off sprints'}
                                </button>
                            </div>
                        </fieldset>
                    </form>
                )}
                <ErrorBanner message={error}/>
                {items.map((s) => (
                    <div
                        key={s.id}
                        style={styles.row}
                    >
                        <span style={styles.name}>{sprintName(s)}</span>
                        <span style={styles.dates}>{sprintDates(s, settings?.timezone ?? tz)}</span>
                        <span>{state(s)}</span>
                    </div>
                ))}
                <div style={styles.actions}>
                    <button
                        ref={closeRef}
                        type='button'
                        style={control.button}
                        onClick={onClose}
                    >
                        {'Close'}
                    </button>
                </div>
            </div>
        </div>
    );
}

export function SprintsButton({projectId, sprints, isTeamAdmin}: Props) {
    const [openFor, setOpenFor] = useState<string | null>(null); // the project it was opened for
    const buttonRef = useRef<HTMLButtonElement>(null);

    // A dialog left open does not follow the user to another project.
    useEffect(() => setOpenFor(null), [projectId]);

    return (
        <>
            <button
                ref={buttonRef}
                type='button'
                style={control.button}
                onClick={() => setOpenFor(projectId)}
            >
                {'Sprints'}
            </button>
            {openFor === projectId && (
                <SprintDialog
                    key={projectId}
                    projectId={projectId}
                    sprints={sprints}
                    isTeamAdmin={isTeamAdmin}
                    onClose={() => {
                        setOpenFor(null);
                        buttonRef.current?.focus();
                    }}
                />
            )}
        </>
    );
}
