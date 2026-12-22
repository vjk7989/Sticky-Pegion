// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {createTestCase, createTestSuite, deleteTestCase, deleteTestSuite, getProjectTests, patchTestCase, renameTestSuite} from '../client';
import {sp} from '../style_tokens';
import type {Project, ProjectTests, TestCase, TestSuite} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    heading: {flex: 1, margin: 0, fontSize: sp.fontSize14, fontWeight: 600},
    row: {display: 'flex', alignItems: 'flex-start', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    grow: {flex: 1, minWidth: 0},
    steps: {whiteSpace: 'pre-wrap', color: sp.textSecondary, fontSize: sp.fontSize12},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const suiteFields: FormField[] = [{key: 'name', label: 'Name', type: 'text', required: true, maxLength: 128}];
const caseFields: FormField[] = [
    {key: 'title', label: 'Title', type: 'text', required: true, maxLength: 256},
    {key: 'steps', label: 'Steps', type: 'textarea', maxLength: 4000},
];

type Dialog = {
    title: string;
    submitLabel: string;
    fields: FormField[];
    initial: Record<string, string>;
    save: (v: Record<string, string>) => Promise<unknown>;
};

export function QaCases({project}: {project: Project}) {
    const [data, setData] = useState<ProjectTests | null>(null);
    const [failed, setFailed] = useState(false);
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);
    const latest = useRef(0);

    // Only the newest request may write state.
    const load = useCallback(() => {
        const seq = ++latest.current;
        getProjectTests(project.id).then((res) => {
            if (seq === latest.current) {
                setData(res);
                setFailed(false);
            }
        }, () => {
            if (seq === latest.current) {
                setData(null);
                setFailed(true);
            }
        });
    }, [project.id]);

    useEffect(() => {
        setData(null);
        setFailed(false);
        setDialog(null);
        setConfirmFor('');
        setError('');
        load();
    }, [load]);

    const remove = async (action: () => Promise<void>) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await action();
            load();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        } finally {
            deletingRef.current = false;
            setDeleting(false);
        }
        setConfirmFor('');
    };

    const newSuite = () => setDialog({
        title: 'New suite',
        submitLabel: 'Create',
        fields: suiteFields,
        initial: {},
        save: (v) => createTestSuite(project.id, v.name),
    });
    const renameSuite = (s: TestSuite) => setDialog({
        title: 'Rename suite',
        submitLabel: 'Save',
        fields: suiteFields,
        initial: {name: s.name},
        save: (v) => renameTestSuite(s.id, v.name),
    });
    const newCase = (s: TestSuite) => setDialog({
        title: 'New case',
        submitLabel: 'Create',
        fields: caseFields,
        initial: {},
        save: (v) => createTestCase(s.id, {title: v.title, steps: v.steps}),
    });
    const editCase = (c: TestCase) => setDialog({
        title: 'Edit case',
        submitLabel: 'Save',
        fields: caseFields,
        initial: {title: c.title, steps: c.steps},
        save: (v) => patchTestCase(c.id, {title: v.title, steps: v.steps}),
    });

    const deleteControls = (id: string, name: string, question: string, action: () => Promise<void>) => (confirmFor === id ? (
        <>
            <span>{question}</span>
            <button
                type='button'
                style={control.button}
                aria-label={`Confirm delete ${name}`}
                disabled={deleting}
                onClick={() => remove(action)}
            >
                {'Confirm delete'}
            </button>
            <button
                type='button'
                style={control.button}
                aria-label='Cancel delete'
                disabled={deleting}
                onClick={() => setConfirmFor('')}
            >
                {'Cancel'}
            </button>
        </>
    ) : (
        <button
            type='button'
            style={control.button}
            aria-label={`Delete ${name}`}
            onClick={() => setConfirmFor(id)}
        >
            {'Delete'}
        </button>
    ));

    if (failed) {
        return <p style={styles.muted}>{'Tests are unavailable.'}</p>;
    }
    if (!data) {
        return null;
    }

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={newSuite}
                >
                    {'New suite'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {data.truncated && <p style={styles.muted}>{'Showing the first 2000 cases'}</p>}
            {data.suites.length === 0 && <p style={styles.muted}>{'No test suites yet.'}</p>}
            {data.suites.map((s) => {
                const cases = data.cases.filter((c) => c.suite_id === s.id);
                return (
                    <section
                        key={s.id}
                        aria-label={s.name}
                    >
                        <div style={styles.bar}>
                            <h3 style={styles.heading}>{s.name}</h3>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`New case in ${s.name}`}
                                onClick={() => newCase(s)}
                            >
                                {'New case'}
                            </button>
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Rename ${s.name}`}
                                onClick={() => renameSuite(s)}
                            >
                                {'Rename'}
                            </button>
                            {deleteControls(s.id, s.name, `Delete "${s.name}"? This also deletes ${cases.length} ${cases.length === 1 ? 'case' : 'cases'}.`, () => deleteTestSuite(s.id))}
                        </div>
                        {cases.map((c) => (
                            <div
                                key={c.id}
                                style={styles.row}
                            >
                                <div style={styles.grow}>
                                    <div>{c.title}</div>
                                    <div style={styles.steps}>{c.steps}</div>
                                </div>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Edit ${c.title}`}
                                    onClick={() => editCase(c)}
                                >
                                    {'Edit'}
                                </button>
                                {deleteControls(c.id, c.title, `Delete "${c.title}"?`, () => deleteTestCase(c.id))}
                            </div>
                        ))}
                    </section>
                );
            })}
            {dialog && (
                <FormDialog
                    title={dialog.title}
                    fields={dialog.fields}
                    initial={dialog.initial}
                    submitLabel={dialog.submitLabel}
                    onSubmit={async (v) => {
                        await dialog.save(v);
                        load();
                    }}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
}
