// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {rowName, swap} from './card_type_form';
import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {createSurvey} from '../client';
import {sp} from '../style_tokens';
import type {Survey, SurveyInput, SurveyQuestion} from '../types';

type Props = {
    teamId: string;
    onSaved: (saved: Survey) => void;
    onClose: () => void;
};

type Kind = SurveyQuestion['kind'];
type OptionRow = {key: number; label: string};
type QuestionRow = {key: number; text: string; kind: Kind; options: OptionRow[]};

const KINDS: Array<[Kind, string]> = [
    ['one', 'Pick one'],
    ['many', 'Pick several'],
    ['text', 'Text'],
];

const NAMING: Array<[string, boolean, string]> = [
    ['Named', false, 'You see who answered what.'],
    ['Anonymous', true, 'Results appear only after closing and with at least 3 answers.'],
];

const MAX_QUESTIONS = 20;
const MAX_OPTIONS = 20;

const styles = {
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 560, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    label: {fontSize: sp.fontSize12, fontWeight: 600, marginBottom: sp.space4},
    row: {display: 'flex', alignItems: 'center', gap: sp.space4, marginBottom: sp.space4},
    grow: {...control.input, flex: 1, minWidth: 0},
    options: {marginLeft: sp.space24, marginBottom: sp.space8},
    naming: {border: 'none', padding: 0, margin: `${sp.space16} 0 0`},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    note: {color: sp.textSecondary, fontSize: sp.fontSize12, margin: `${sp.space8} 0`},
    footer: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

function problem(title: string, questions: QuestionRow[], anonymous: boolean | null): string {
    if (!title.trim()) {
        return 'Enter a title for the survey.';
    }
    if (questions.length === 0) {
        return 'Add at least one question.';
    }
    if (questions.some((q) => !q.text.trim())) {
        return 'Every question needs text.';
    }
    for (let i = 0; i < questions.length; i++) {
        if (questions[i].kind !== 'text') {
            const labels = questions[i].options.map((o) => o.label.trim().toLowerCase()).filter(Boolean);
            if (labels.length < 2) {
                return `Question ${i + 1} needs at least 2 options.`;
            }
            if (new Set(labels).size < labels.length) {
                return `Question ${i + 1} has the same option twice.`;
            }
        }
    }
    if (anonymous === null) {
        return 'Choose named or anonymous.';
    }
    return '';
}

export default function SurveyForm({teamId, onSaved, onClose}: Props) {
    const nextKey = useRef(0);
    const newKey = () => nextKey.current++;
    const emptyOptions = () => [{key: newKey(), label: ''}, {key: newKey(), label: ''}];
    const newQuestion = (): QuestionRow => ({key: newKey(), text: '', kind: 'one', options: emptyOptions()});
    const [title, setTitle] = useState('');
    const [questions, setQuestions] = useState<QuestionRow[]>(() => [newQuestion()]);
    const [anonymous, setAnonymous] = useState<boolean | null>(null);
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const formRef = useRef<HTMLFormElement>(null);
    const titleRef = useRef<HTMLInputElement>(null);

    // Ids of the elements to try to focus after the next render, best first.
    const focusNext = useRef<string[]>([]);
    const uid = useRef(`survey-form-${Math.random().toString(36).slice(2)}`).current;
    const elementId = (part: string) => `${uid}-${part}`;

    useEffect(() => {
        titleRef.current?.focus();
    }, []);

    useEffect(() => {
        if (focusNext.current.length === 0) {
            return;
        }
        const elements = focusNext.current.map((id) => formRef.current?.querySelector<HTMLButtonElement | HTMLInputElement>(`#${id}`));
        elements.find((el) => el && !el.disabled)?.focus();
        focusNext.current = [];
    });

    const questionTexts = questions.map((q) => q.text);

    const patchQuestion = (key: number, patch: Partial<QuestionRow>) => setQuestions((prev) => prev.map((q) => (q.key === key ? {...q, ...patch} : q)));

    // Keeps focus on the pressed arrow, or on the other one when the row reached an end.
    const focusMoved = (key: number, up: boolean) => {
        focusNext.current = [elementId(`${up ? 'up' : 'down'}-${key}`), elementId(`${up ? 'down' : 'up'}-${key}`)];
    };

    // Focuses the row that takes the removed one's place, else the one before, else the add button.
    const focusAfterRemove = (rows: Array<{key: number}>, i: number, addId: string) => {
        const neighbour = rows[i + 1] ?? rows[i - 1];
        focusNext.current = [elementId(neighbour ? `name-${neighbour.key}` : addId)];
    };

    const addQuestion = () => {
        const question = newQuestion();
        focusNext.current = [elementId(`name-${question.key}`)];
        setQuestions((prev) => [...prev, question]);
    };

    const addOption = (q: QuestionRow) => {
        const key = newKey();
        focusNext.current = [elementId(`name-${key}`)];
        patchQuestion(q.key, {options: [...q.options, {key, label: ''}]});
    };

    const changeKind = (q: QuestionRow, kind: Kind) => {
        let options = q.options;
        if (kind === 'text') {
            options = [];
        } else if (q.kind === 'text') {
            options = emptyOptions();
        }
        patchQuestion(q.key, {kind, options});
    };

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current) {
            return;
        }
        const invalid = problem(title, questions, anonymous);
        setError(invalid);
        if (invalid) {
            return;
        }
        const input: SurveyInput = {
            title,
            anonymous: anonymous === true,
            questions: questions.map((q) => ({
                text: q.text,
                kind: q.kind,
                ...(q.kind === 'text' ? {} : {options: q.options.filter((o) => o.label.trim()).map((o) => ({label: o.label}))}),
            })),
        };
        pendingRef.current = true;
        setPending(true);
        try {
            onSaved(await createSurvey(teamId, input));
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
                    {'New survey'}
                </h2>
                <div style={styles.field}>
                    <label
                        htmlFor={elementId('title')}
                        style={styles.label}
                    >
                        {'Title'}
                    </label>
                    <input
                        ref={titleRef}
                        id={elementId('title')}
                        type='text'
                        maxLength={128}
                        value={title}
                        style={control.input}
                        onChange={(e) => setTitle(e.target.value)}
                    />
                </div>

                <div style={styles.label}>{'Questions'}</div>
                {questions.map((q, i) => {
                    const rowLabel = rowName(questionTexts, i, 'question');
                    const questionName = rowLabel === `question ${i + 1}` ? rowLabel : `question ${rowLabel}`;
                    const optionNames = q.options.map((o) => o.label);
                    return (
                        <div key={q.key}>
                            <div style={styles.row}>
                                <input
                                    id={elementId(`name-${q.key}`)}
                                    type='text'
                                    aria-label={`Question ${i + 1} text`}
                                    maxLength={255}
                                    value={q.text}
                                    style={styles.grow}
                                    onChange={(e) => patchQuestion(q.key, {text: e.target.value})}
                                />
                                <select
                                    aria-label={`Question ${i + 1} kind`}
                                    value={q.kind}
                                    style={control.select}
                                    onChange={(e) => changeKind(q, e.target.value as Kind)}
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
                                {button(`Move ${questionName} up`, icon('chevron-up'), () => {
                                    focusMoved(q.key, true);
                                    setQuestions((prev) => swap(prev, i, i - 1));
                                }, i === 0, elementId(`up-${q.key}`))}
                                {button(`Move ${questionName} down`, icon('chevron-down'), () => {
                                    focusMoved(q.key, false);
                                    setQuestions((prev) => swap(prev, i, i + 1));
                                }, i === questions.length - 1, elementId(`down-${q.key}`))}
                                {button(`Remove ${questionName}`, icon('close'), () => {
                                    focusAfterRemove(questions, i, 'add-question');
                                    setQuestions((prev) => prev.filter((x) => x.key !== q.key));
                                })}
                            </div>
                            {q.kind !== 'text' && (
                                <div style={styles.options}>
                                    {q.options.map((o, j) => (
                                        <div
                                            key={o.key}
                                            style={styles.row}
                                        >
                                            <input
                                                id={elementId(`name-${o.key}`)}
                                                type='text'
                                                aria-label={`Question ${i + 1} option ${j + 1}`}
                                                maxLength={128}
                                                value={o.label}
                                                style={styles.grow}
                                                onChange={(e) => patchQuestion(q.key, {options: q.options.map((x) => (x.key === o.key ? {...x, label: e.target.value} : x))})}
                                            />
                                            {button(`Remove option ${rowName(optionNames, j, 'option')} from ${questionName}`, icon('close'), () => {
                                                focusAfterRemove(q.options, j, `add-option-${q.key}`);
                                                patchQuestion(q.key, {options: q.options.filter((x) => x.key !== o.key)});
                                            })}
                                        </div>
                                    ))}
                                    {button(
                                        `Add option to ${questionName}`,
                                        <>{icon('plus')}{' Add option'}</>,
                                        () => addOption(q),
                                        q.options.length >= MAX_OPTIONS,
                                        elementId(`add-option-${q.key}`),
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}
                <button
                    type='button'
                    id={elementId('add-question')}
                    style={control.button}
                    disabled={questions.length >= MAX_QUESTIONS}
                    onClick={addQuestion}
                >
                    {icon('plus')}{' Add question'}
                </button>

                <fieldset style={styles.naming}>
                    <legend style={styles.label}>{'Named or anonymous'}</legend>
                    {NAMING.map(([label, value, explanation]) => (
                        <div
                            key={label}
                            style={styles.row}
                        >
                            <input
                                id={elementId(label)}
                                type='radio'
                                name={elementId('naming')}
                                aria-describedby={elementId(`${label}-explanation`)}
                                checked={anonymous === value}
                                onChange={() => setAnonymous(value)}
                            />
                            <label htmlFor={elementId(label)}>{label}</label>
                            <span
                                id={elementId(`${label}-explanation`)}
                                style={styles.muted}
                            >
                                {explanation}
                            </span>
                        </div>
                    ))}
                </fieldset>
                <div style={styles.note}>{'Only you will see the results'}</div>
                <div style={styles.note}>{'A published survey cannot be edited'}</div>

                <ErrorBanner message={error}/>
                <div style={styles.note}>{'Everyone in this team gets an Inbox notice when you publish. You can also share it in a channel next.'}</div>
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
                        {'Publish and notify team'}
                    </button>
                </div>
            </form>
        </div>
    );
}
