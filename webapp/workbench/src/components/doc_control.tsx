// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {TaskItem, TaskList} from '@tiptap/extension-list';
import {EditorContent, useEditor} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {DocReleaseForm} from './doc_release_form';
import {ErrorBanner} from './hr_form_dialog';

import {closeDocRelease, getDocReaders, getDocRelease, listDocReleases, signDocRelease} from '../client';
import {sp} from '../style_tokens';
import type {DocReaders, DocRelease, DocReleaseDetail, DocReleaseStatus, DocSignoff} from '../types';

type Props = {
    docId: string;
    teamId: string;
    userId: string;
};

const styles = {
    root: {marginBottom: sp.space12, color: sp.text, fontSize: sp.fontSize14},
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8},
    details: {maxHeight: '50vh', overflowY: 'auto', marginTop: sp.space8, padding: sp.space12, border: `1px solid ${sp.border}`, borderRadius: sp.radius8, background: sp.panelBg},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: `${sp.space8} 0`},
    row: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8, margin: `${sp.space8} 0`},
    area: {...control.input, width: '100%', height: 'auto', minHeight: 64, padding: sp.space8, whiteSpace: 'pre-wrap'},
    list: {margin: `${sp.space4} 0`, paddingLeft: sp.space16},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const STATUS: Record<DocReleaseStatus, string> = {
    review: 'in review',
    effective: 'effective',
    superseded: 'superseded',
    rejected: 'rejected',
    withdrawn: 'withdrawn',
    retired: 'retired',
};

const pad = (n: number) => String(n).padStart(2, '0');

const day = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const releaseName = (r: DocRelease) => (r.number > 0 ? `Version ${r.number}` : 'Submission');

function ReleaseText({content}: {content: unknown}) {
    const editor = useEditor({
        editable: false,
        extensions: [StarterKit.configure({link: {openOnClick: false}}), TaskList, TaskItem.configure({nested: true})],

        // Only JSON objects: TipTap would parse a string as HTML.
        content: typeof content === 'object' && content ? content : '',
    });
    return (
        <div className='wb-doc-editor'>
            <EditorContent editor={editor}/>
        </div>
    );
}

export function DocControl({docId, teamId, userId}: Props) {
    const [data, setData] = useState<{releases: DocRelease[]; can_admin: boolean} | null>(null);
    const [tick, setTick] = useState(0);
    const [formOpen, setFormOpen] = useState(false);
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState('');
    const [preselected, setPreselected] = useState('');
    const [detail, setDetail] = useState<DocReleaseDetail | null>(null);
    const [detailError, setDetailError] = useState('');
    const [readersFor, setReadersFor] = useState('');
    const [readers, setReaders] = useState<{id: string; data: DocReaders | null} | null>(null);
    const [rejectFor, setRejectFor] = useState('');
    const [retireFor, setRetireFor] = useState('');
    const [note, setNote] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);

    const releases = data?.releases ?? [];
    const effective = releases.find((r) => r.status === 'effective');
    const review = releases.find((r) => r.status === 'review');
    const shown = releases.find((r) => r.id === selected) ?? releases.find((r) => r.id === preselected) ?? effective ?? releases[0];
    const shownId = shown?.id ?? '';
    const detailId = open ? shownId : '';
    const readersId = open && readersFor === shownId ? shownId : '';

    // Each load drops its reply once a newer one has started or the component is gone.
    useEffect(() => {
        let cancelled = false;
        listDocReleases(docId).then((d) => {
            if (!cancelled) {
                setData(d);
            }
        }).catch(() => {
            // Keep the last list; before the first one there is nothing to render.
        });
        return () => {
            cancelled = true;
        };
    }, [docId, tick]);

    useEffect(() => {
        let cancelled = false;
        setDetailError('');
        if (detailId) {
            getDocRelease(detailId).then((d) => {
                if (!cancelled) {
                    setDetail(d);
                }
            }).catch(() => {
                if (!cancelled) {
                    setDetail(null);
                    setDetailError('Could not load the release text.');
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [detailId, tick]);

    useEffect(() => {
        let cancelled = false;
        if (readersId) {
            getDocReaders(readersId).then((d) => {
                if (!cancelled) {
                    setReaders({id: readersId, data: d});
                }
            }).catch(() => {
                if (!cancelled) {
                    setReaders({id: readersId, data: null});
                }
            });
        }
        return () => {
            cancelled = true;
        };
    }, [readersId, tick]);

    if (!data) {
        return null;
    }

    const refetch = () => setTick((t) => t + 1);

    const act = async (fn: () => Promise<unknown>) => {
        if (busyRef.current) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        setError('');
        try {
            await fn();
            setRejectFor('');
            setRetireFor('');
        } catch (err) {
            setError((err as Error).message);
        }
        busyRef.current = false;
        setBusy(false);
        refetch();
    };

    const form = formOpen && (
        <DocReleaseForm
            docId={docId}
            teamId={teamId}
            userId={userId}
            onDone={() => {
                setFormOpen(false);
                refetch();
            }}
            onCancel={() => setFormOpen(false)}
        />
    );
    const submitButton = !formOpen && !review && (
        <button
            type='button'
            style={control.button}
            onClick={() => setFormOpen(true)}
        >
            {'Submit for approval'}
        </button>
    );

    if (!shown) {
        return (
            <div style={styles.root}>
                {submitButton}
                {form}
            </div>
        );
    }

    // The text on screen: signing is only offered for exactly this release.
    const text = detail && detail.release.id === shown.id ? detail : null;
    const names = text?.usernames ?? {};
    const name = (id: string) => names[id] || id;
    const signoffLine = (s: DocSignoff) => {
        if (s.state === 'pending') {
            return `${name(s.user_id)}: pending`;
        }
        return `${name(s.user_id)}: ${s.state} on ${day(s.signed_at)}${s.note ? ` (${s.note})` : ''}`;
    };

    const button = (label: string, onClick: () => void, disabled = false, primary = false) => (
        <button
            type='button'
            style={primary ? control.buttonPrimary : control.button}
            disabled={busy || disabled}
            onClick={onClick}
        >
            {label}
        </button>
    );

    const list = readers && readers.id === shown.id ? readers.data : null;
    const reader = (id: string) => list?.usernames[id] || id;

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <span>
                    {effective ? `Version ${effective.number} effective since ${day(effective.effective_at)}` : 'No version is effective'}
                    {' · The text below is the working draft'}
                </span>
                {review && <span>{`Waiting for approval (${review.approved} of ${review.approvers})`}</span>}
                {review?.my_action === 'approve' && <strong>{'Your approval is needed'}</strong>}
                {effective?.my_action === 'read' && <strong>{'Please read and confirm'}</strong>}
                <button
                    type='button'
                    style={control.button}
                    aria-expanded={open}
                    onClick={() => {
                        // Fixed at opening, so approving does not move the view to another release.
                        if (!open) {
                            setPreselected(releases.find((r) => r.my_action === 'approve')?.id ?? '');
                        }
                        setOpen(!open);
                    }}
                >
                    {'Details'}
                </button>
                {submitButton}
            </div>
            {form}
            <ErrorBanner message={error}/>
            {open && (
                <section
                    aria-label='Release details'
                    style={styles.details}
                >
                    <h3 style={styles.heading}>{`${releaseName(shown)} (${STATUS[shown.status]}): ${shown.title}`}</h3>
                    {shown.change_note && <div>{shown.change_note}</div>}
                    <ErrorBanner message={detailError}/>
                    {!text && !detailError && <div style={styles.muted}>{'Loading release text…'}</div>}
                    {text && (
                        <>
                            <div style={styles.muted}>{`Submitted by ${name(shown.submitted_by)} on ${day(shown.create_at)}`}</div>
                            <ReleaseText
                                key={shown.id}
                                content={text.content}
                            />
                            <h4 style={styles.heading}>{'Approvals'}</h4>
                            <ul style={styles.list}>
                                {text.signoffs.map((s) => <li key={s.user_id}>{signoffLine(s)}</li>)}
                            </ul>
                        </>
                    )}
                    <div style={styles.row}>
                        {shown.my_action === 'approve' && (
                            <>
                                {button('Approve', () => act(() => signDocRelease(shown.id, 'approve')), !text, true)}
                                {button('Reject', () => {
                                    setNote('');
                                    setRejectFor(shown.id);
                                }, !text)}
                            </>
                        )}
                        {shown.my_action === 'read' && button('I have read and understood this version', () => act(() => signDocRelease(shown.id, 'read')), !text, true)}
                        {shown.status === 'review' && (data.can_admin || shown.submitted_by === userId) && button('Withdraw', () => act(() => closeDocRelease(shown.id)))}
                        {shown.status === 'effective' && data.can_admin && retireFor !== shown.id && button('Retire', () => setRetireFor(shown.id))}
                        {shown.status === 'effective' && data.can_admin && retireFor === shown.id && (
                            <>
                                <span>{'Retire this version?'}</span>
                                {button('Confirm retire', () => act(() => closeDocRelease(shown.id)))}
                                {button('Keep', () => setRetireFor(''))}
                            </>
                        )}
                    </div>
                    {shown.my_action === 'approve' && rejectFor === shown.id && (
                        <div>
                            <label>
                                {'Reason for rejection'}
                                <textarea
                                    value={note}
                                    maxLength={500}
                                    style={styles.area}
                                    onChange={(e) => setNote(e.target.value)}
                                />
                            </label>
                            <div style={styles.row}>
                                {button('Confirm rejection', () => act(() => signDocRelease(shown.id, 'reject', note.trim())), !text || !note.trim())}
                                {button('Cancel rejection', () => setRejectFor(''))}
                            </div>
                        </div>
                    )}
                    {shown.effective_at > 0 && (
                        <div>
                            <button
                                type='button'
                                style={control.button}
                                aria-expanded={readersFor === shown.id}
                                onClick={() => setReadersFor((id) => (id === shown.id ? '' : shown.id))}
                            >
                                {`Reading confirmations (${shown.confirmed})`}
                            </button>
                            {readersFor === shown.id && readers?.id === shown.id && !list && (
                                <div style={styles.muted}>{'Reading confirmations are unavailable.'}</div>
                            )}
                            {readersFor === shown.id && list && (
                                <>
                                    {shown.status === 'effective' && (
                                        <>
                                            <div>{`${list.total - list.missing.length} of ${list.total} team members have confirmed`}</div>
                                            {list.missing.length > 0 && <div>{`Still missing: ${list.missing.map(reader).join(', ')}`}</div>}
                                        </>
                                    )}
                                    <ul style={styles.list}>
                                        {list.confirmed.map((s) => <li key={s.user_id}>{`${reader(s.user_id)}: confirmed on ${day(s.signed_at)}`}</li>)}
                                    </ul>
                                </>
                            )}
                        </div>
                    )}
                    <h4 style={styles.heading}>{'Releases'}</h4>
                    <ul style={styles.list}>
                        {releases.map((r) => (
                            <li key={r.id}>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-current={r.id === shown.id}
                                    onClick={() => {
                                        setSelected(r.id);
                                        setError('');
                                    }}
                                >
                                    {`${releaseName(r)}, ${STATUS[r.status]}, ${day(r.create_at)}`}
                                </button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
}
