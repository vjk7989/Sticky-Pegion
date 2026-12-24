// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {displayName} from '../people_store';
import {sp} from '../style_tokens';
import type {SurveyResults, TeamUser} from '../types';

type Props = {
    results: SurveyResults;
    users: TeamUser[];
};

const styles = {
    root: {color: sp.text},
    note: {color: sp.textSecondary, fontSize: sp.fontSize12, margin: `0 0 ${sp.space8}`},
    question: {fontSize: sp.fontSize14, fontWeight: 600, margin: `${sp.space16} 0 ${sp.space8}`, whiteSpace: 'pre-wrap'},
    list: {listStyle: 'none', margin: 0, padding: 0},
    item: {marginBottom: sp.space8},
    line: {display: 'flex', justifyContent: 'space-between', gap: sp.space8},
    track: {height: sp.space8, borderRadius: sp.radius4, background: sp.border, overflow: 'hidden'},
    fill: {height: '100%', background: sp.primary},
    text: {whiteSpace: 'pre-wrap', overflowWrap: 'anywhere'},
    names: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const answersText = (n: number) => `${n} ${n === 1 ? 'answer' : 'answers'}`;

export default function SurveyResultsView({results, users}: Props) {
    if (results.hidden === 'open') {
        return (
            <div style={styles.root}>
                <p>{'Results appear after you close the survey.'}</p>
                <p style={styles.note}>{answersText(results.answer_count)}</p>
            </div>
        );
    }
    if (results.hidden === 'few') {
        return <p style={styles.root}>{'Too few answers to show without revealing who wrote them.'}</p>;
    }

    // An anonymous survey carries no user ids, so it gets no name and no placeholder.
    const name = (id: string) => {
        const user = users.find((u) => u.id === id);
        return user ? displayName(user) : 'Former member';
    };
    const percent = (count: number) => (results.answer_count > 0 ? Math.round((count / results.answer_count) * 100) : 0);

    return (
        <div style={styles.root}>
            <p style={styles.note}>{`Percentages are of ${answersText(results.answer_count)}.`}</p>
            {results.questions.map((q) => (
                <section key={q.id}>
                    <h3 style={styles.question}>{q.text}</h3>
                    <ul style={styles.list}>
                        {q.options.map((o) => (
                            <li
                                key={o.id}
                                style={styles.item}
                            >
                                <div style={styles.line}>
                                    <span>{o.label}</span>
                                    <span>{`${o.count} (${percent(o.count)}%)`}</span>
                                </div>
                                <div
                                    aria-hidden='true'
                                    style={styles.track}
                                >
                                    <div style={{...styles.fill, width: `${percent(o.count)}%`}}/>
                                </div>
                                {o.user_ids && o.user_ids.length > 0 && <div style={styles.names}>{o.user_ids.map(name).join(', ')}</div>}
                            </li>
                        ))}
                        {q.texts.map((t, i) => (
                            <li
                                key={i} // eslint-disable-line react/no-array-index-key -- texts have no id and are shown as received
                                style={styles.item}
                            >
                                <div style={styles.text}>{t.text}</div>
                                {t.user_id && <div style={styles.names}>{name(t.user_id)}</div>}
                            </li>
                        ))}
                    </ul>
                    {q.kind === 'text' && q.texts.length === 0 && <p style={styles.note}>{'No text answers.'}</p>}
                </section>
            ))}
        </div>
    );
}
