// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {ApiError, answerSurvey} from '../client';
import {sp} from '../style_tokens';
import type {Survey, SurveyAnswers, SurveyQuestion} from '../types';

type Props = {
    survey: Survey;
    authorName: string;

    // The survey changed for this user (answered, or a 409 says it was closed or answered meanwhile): refetch it.
    onAnswered: () => void;
};

const styles = {
    form: {color: sp.text},
    note: {color: sp.textSecondary, fontSize: sp.fontSize12, margin: `0 0 ${sp.space8}`},
    question: {border: 'none', padding: 0, margin: `${sp.space16} 0 0`},
    legend: {display: 'block', fontSize: sp.fontSize14, fontWeight: 600, marginBottom: sp.space4, whiteSpace: 'pre-wrap'},
    choice: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space4},
    textarea: {...control.input, display: 'block', width: '100%', height: 'auto', padding: sp.space8, whiteSpace: 'pre-wrap'},
    footer: {marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

// Only the questions that have an answer; only spaces is not one.
function answered(questions: SurveyQuestion[], values: SurveyAnswers): SurveyAnswers {
    return Object.fromEntries(questions.map((q) => [q.id, (values[q.id] ?? []).filter((v) => v.trim())] as const).filter(([, v]) => v.length > 0));
}

export default function SurveyAnswer({survey, authorName, onAnswered}: Props) {
    const [values, setValues] = useState<SurveyAnswers>({});
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const uid = useRef(`survey-answer-${Math.random().toString(36).slice(2)}`).current;
    const answers = answered(survey.questions, values);
    const empty = Object.keys(answers).length === 0;

    const set = (id: string, value: string[]) => setValues((prev) => ({...prev, [id]: value}));

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || empty) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await answerSurvey(survey.id, answers);
            onAnswered();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            pendingRef.current = false;
            setPending(false);
            if (err instanceof ApiError && err.status === 409) {
                onAnswered();
            }
        }
    };

    const choices = (q: SurveyQuestion, i: number) => {
        const picked = values[q.id] ?? [];
        const one = q.kind === 'one';
        return (
            <fieldset
                key={q.id}
                style={styles.question}
            >
                <legend style={styles.legend}>{q.text}</legend>
                {q.options.map((o) => (
                    <label
                        key={o.id}
                        style={styles.choice}
                    >
                        <input
                            type={one ? 'radio' : 'checkbox'}
                            name={`${uid}-${q.id}`}
                            checked={picked.includes(o.id)}
                            onChange={(e) => {
                                if (one) {
                                    set(q.id, [o.id]);
                                } else {
                                    set(q.id, e.target.checked ? [...picked, o.id] : picked.filter((id) => id !== o.id));
                                }
                            }}
                        />
                        {o.label}
                    </label>
                ))}
                {one && (
                    <button
                        type='button'
                        style={control.button}
                        aria-label={`Clear question ${i + 1}`}
                        disabled={picked.length === 0}
                        onClick={(e) => {
                            // The button turns off, so focus moves back to the question's first choice.
                            e.currentTarget.closest('fieldset')?.querySelector('input')?.focus();
                            set(q.id, []);
                        }}
                    >
                        {'Clear'}
                    </button>
                )}
            </fieldset>
        );
    };

    return (
        <form
            style={styles.form}
            onSubmit={submit}
        >
            <p style={styles.note}>
                {survey.anonymous ? 'Anonymous: nobody sees who wrote what.' : `${authorName} will see your name next to your answers.`}
            </p>
            <p style={styles.note}>{'You can\'t change your answer later.'}</p>
            {survey.questions.map((q, i) => (q.kind === 'text' ? (
                <div
                    key={q.id}
                    style={styles.question}
                >
                    <label
                        htmlFor={`${uid}-${q.id}`}
                        style={styles.legend}
                    >
                        {q.text}
                    </label>
                    <textarea
                        id={`${uid}-${q.id}`}
                        rows={3}
                        maxLength={1000}
                        value={values[q.id]?.[0] ?? ''}
                        style={styles.textarea}
                        onChange={(e) => set(q.id, [e.target.value])}
                    />
                </div>
            ) : choices(q, i)))}
            <ErrorBanner message={error}/>
            <div style={styles.footer}>
                <button
                    type='submit'
                    style={control.buttonPrimary}
                    disabled={empty || pending}
                >
                    {'Submit answers'}
                </button>
            </div>
        </form>
    );
}
