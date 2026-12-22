// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {createIssue, createTestRun, deleteTestRun, getProjectTests, getTestRun, listTestRuns, patchTestResult} from '../client';
import {sp} from '../style_tokens';
import type {Project, Status, TestResult, TestRunDetail, TestRunSummary, TestStatus, TestSuite} from '../types';

const STATUS_NAMES: Record<TestStatus, string> = {untested: 'Untested', passed: 'Passed', failed: 'Failed', blocked: 'Blocked'};

const styles = {
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8},
    form: {display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: sp.space8, margin: `${sp.space12} 0`},
    list: {listStyle: 'none', padding: 0, margin: `${sp.space12} 0`},
    row: {padding: `${sp.space8} 0`, borderBottom: `1px solid ${sp.border}`},
    heading: {fontSize: sp.fontSize14, fontWeight: 600, margin: `${sp.space16} 0 ${sp.space8}`},
    steps: {whiteSpace: 'pre-wrap', margin: `${sp.space8} 0`},
    muted: {opacity: 0.7},
} satisfies Record<string, React.CSSProperties>;

const pad = (n: number) => String(n).padStart(2, '0');

const day = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const countsText = ({counts}: TestRunSummary) => `${counts.passed} passed · ${counts.failed} failed · ${counts.blocked} blocked · ${counts.untested} untested`;

type Act = (fn: () => Promise<unknown>) => Promise<void>;

type RowProps = {project: Project; statuses: Status[]; result: TestResult; act: Act};

function ResultRow({project, statuses, result, act}: RowProps) {
    const [showSteps, setShowSteps] = useState(false);
    const [note, setNote] = useState(result.note);
    const [number, setNumber] = useState('');
    const [pending, setPending] = useState(false);
    const title = result.case_title;

    useEffect(() => setNote(result.note), [result.note]);

    const issueAction = async (fn: () => Promise<unknown>) => {
        setPending(true);
        await act(fn);
        setPending(false);
    };

    const link = () => issueAction(async () => {
        await patchTestResult(result.id, {issue_number: Number(number)});
        setNumber('');
    });

    const create = () => issueAction(async () => {
        const issue = await createIssue(project.id, {
            title: Array.from(`Failed: ${title}`).slice(0, 256).join(''),
            description: [result.steps, note].filter(Boolean).join('\n\n'),
            status_id: statuses[0].id,
        });
        try {
            await patchTestResult(result.id, {issue_number: issue.number});
        } catch {
            throw new Error(`Issue ${project.identifier}-${issue.number} created but not linked`);
        }
    });

    return (
        <li style={styles.row}>
            <div style={styles.bar}>
                <span>{title}</span>
                <button
                    type='button'
                    style={control.button}
                    aria-expanded={showSteps}
                    aria-label={`Steps of ${title}`}
                    onClick={() => setShowSteps(!showSteps)}
                >
                    {'Steps'}
                </button>
                <select
                    style={control.select}
                    aria-label={`Status of ${title}`}
                    value={result.status}
                    onChange={(e) => act(() => patchTestResult(result.id, {status: e.target.value as TestStatus}))}
                >
                    {Object.entries(STATUS_NAMES).map(([value, name]) => (
                        <option
                            key={value}
                            value={value}
                        >
                            {name}
                        </option>
                    ))}
                </select>
                <input
                    type='text'
                    style={control.input}
                    aria-label={`Note for ${title}`}
                    placeholder='Note'
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    onBlur={() => {
                        if (note !== result.note) {
                            act(() => patchTestResult(result.id, {note}));
                        }
                    }}
                />
                {result.issue_number ? (
                    <>
                        <span>{`${project.identifier}-${result.issue_number}`}</span>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Unlink issue from ${title}`}
                            disabled={pending}
                            onClick={() => issueAction(() => patchTestResult(result.id, {issue_number: 0}))}
                        >
                            {'Unlink'}
                        </button>
                    </>
                ) : (
                    <>
                        <input
                            type='number'
                            min={1}
                            style={control.input}
                            aria-label={`Issue number for ${title}`}
                            placeholder='Issue number'
                            value={number}
                            onChange={(e) => setNumber(e.target.value)}
                        />
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Link issue to ${title}`}
                            disabled={pending || !(Number.isInteger(Number(number)) && Number(number) > 0)}
                            onClick={link}
                        >
                            {'Link'}
                        </button>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Create issue for ${title}`}
                            disabled={pending || statuses.length === 0}
                            onClick={create}
                        >
                            {'Create issue'}
                        </button>
                    </>
                )}
            </div>
            {showSteps && <div style={styles.steps}>{result.steps}</div>}
        </li>
    );
}

type NewRunProps = {projectId: string; act: Act; onClose: () => void};

function NewRun({projectId, act, onClose}: NewRunProps) {
    const [suites, setSuites] = useState<TestSuite[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [name, setName] = useState('');
    const [unchecked, setUnchecked] = useState<string[]>([]);
    const [pending, setPending] = useState(false);

    useEffect(() => {
        let cancelled = false;
        getProjectTests(projectId).then((res) => {
            if (!cancelled) {
                setSuites(res.suites);
            }
        }, () => {
            if (!cancelled) {
                setFailed(true);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [projectId]);

    if (failed) {
        return <p style={styles.muted}>{'Test runs are unavailable.'}</p>;
    }
    if (!suites) {
        return null;
    }

    const picked = suites.filter((s) => !unchecked.includes(s.id)).map((s) => s.id);
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setPending(true);
        await act(async () => {
            await createTestRun(projectId, {name: name.trim(), ...(picked.length < suites.length && {suite_ids: picked})});
            onClose();
        });
        setPending(false);
    };

    return (
        <form
            aria-label='New test run'
            style={styles.form}
            onSubmit={submit}
        >
            <label style={styles.bar}>
                {'Run name'}
                <input
                    type='text'
                    style={control.input}
                    maxLength={128}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                />
            </label>
            {suites.map((s) => (
                <label
                    key={s.id}
                    style={styles.bar}
                >
                    <input
                        type='checkbox'
                        checked={!unchecked.includes(s.id)}
                        onChange={(e) => setUnchecked(e.target.checked ? unchecked.filter((id) => id !== s.id) : [...unchecked, s.id])}
                    />
                    {s.name}
                </label>
            ))}
            <div style={styles.bar}>
                <button
                    type='submit'
                    style={control.button}
                    disabled={pending || !name.trim() || picked.length === 0}
                >
                    {'Create run'}
                </button>
                <button
                    type='button'
                    style={control.button}
                    onClick={onClose}
                >
                    {'Cancel'}
                </button>
            </div>
        </form>
    );
}

type Props = {project: Project; statuses: Status[]};

export function QaRuns({project, statuses}: Props) {
    const [runs, setRuns] = useState<TestRunSummary[] | null>(null);
    const [detail, setDetail] = useState<TestRunDetail | null>(null);
    const [openId, setOpenId] = useState('');
    const [confirmId, setConfirmId] = useState('');
    const [creating, setCreating] = useState(false);
    const [failed, setFailed] = useState(false);
    const [error, setError] = useState('');
    const [version, setVersion] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setFailed(false);
        const fail = () => {
            if (!cancelled) {
                setFailed(true);
            }
        };
        listTestRuns(project.id).then((res) => {
            if (!cancelled) {
                setRuns(res.runs);
            }
        }, fail);
        if (openId) {
            getTestRun(openId).then((res) => {
                if (!cancelled) {
                    setDetail(res);
                }
            }, fail);
        }
        return () => {
            cancelled = true;
        };
    }, [project.id, openId, version]);

    const act: Act = async (fn) => {
        setError('');
        try {
            await fn();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'The change could not be saved.');
        }
        setVersion((v) => v + 1);
    };

    const remove = (id: string) => act(async () => {
        await deleteTestRun(id);
        setConfirmId('');
        setOpenId((current) => (current === id ? '' : current));
    });

    const open = detail && detail.run.id === openId ? detail : null;
    const groups = new Map<string, TestResult[]>();
    for (const r of open?.results ?? []) {
        groups.set(r.suite_name, [...(groups.get(r.suite_name) ?? []), r]);
    }

    return (
        <section aria-label='Test runs'>
            <ErrorBanner message={error}/>
            {creating ? (
                <NewRun
                    projectId={project.id}
                    act={act}
                    onClose={() => setCreating(false)}
                />
            ) : (
                <button
                    type='button'
                    style={control.button}
                    onClick={() => setCreating(true)}
                >
                    {'New run'}
                </button>
            )}
            {failed && <p style={styles.muted}>{'Test runs are unavailable.'}</p>}
            {runs && runs.length === 0 && <p style={styles.muted}>{'No test runs yet.'}</p>}
            <ul style={styles.list}>
                {runs?.map((run) => (
                    <li
                        key={run.id}
                        style={{...styles.row, ...styles.bar}}
                    >
                        <button
                            type='button'
                            style={control.button}
                            aria-expanded={openId === run.id}
                            onClick={() => setOpenId(openId === run.id ? '' : run.id)}
                        >
                            {run.name}
                        </button>
                        <span>{day(run.create_at)}</span>
                        <span>{countsText(run)}</span>
                        {confirmId === run.id ? (
                            <>
                                <span>{'Delete this run?'}</span>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Confirm delete run ${run.name}`}
                                    onClick={() => remove(run.id)}
                                >
                                    {'Confirm delete'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label='Cancel delete'
                                    onClick={() => setConfirmId('')}
                                >
                                    {'Cancel'}
                                </button>
                            </>
                        ) : (
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Delete run ${run.name}`}
                                onClick={() => setConfirmId(run.id)}
                            >
                                {'Delete'}
                            </button>
                        )}
                    </li>
                ))}
            </ul>
            {[...groups].map(([suite, results]) => (
                <section
                    key={suite}
                    aria-label={suite}
                >
                    <h3 style={styles.heading}>{suite}</h3>
                    <ul style={styles.list}>
                        {results.map((r) => (
                            <ResultRow
                                key={r.id}
                                project={project}
                                statuses={statuses}
                                result={r}
                                act={act}
                            />
                        ))}
                    </ul>
                </section>
            ))}
        </section>
    );
}
