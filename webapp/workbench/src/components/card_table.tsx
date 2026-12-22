// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo, useState} from 'react';

import {cardValueText, compareCardValues} from './card_fields';
import {control} from './controls';

import {sp} from '../style_tokens';
import type {Card, CardField, CardType, TeamUser} from '../types';

type Props = {
    cardType: CardType;
    cards: Card[];
    users: TeamUser[];
    onOpen: (card: Card) => void;
};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space8, color: sp.text},
    filter: {...control.input, alignSelf: 'flex-start', width: 280},
    scroll: {overflowX: 'auto'},
    table: {width: '100%', borderCollapse: 'collapse', fontSize: sp.fontSize14},
    th: {textAlign: 'left', height: sp.controlHeight32, padding: `0 ${sp.space12}`, fontSize: sp.fontSize12, fontWeight: 500, color: sp.textSecondary, borderBottom: `1px solid ${sp.divider}`},
    sort: {border: 'none', background: 'transparent', color: 'inherit', font: 'inherit', fontWeight: 500, cursor: 'pointer', padding: 0},
    row: {height: sp.controlHeight40, borderBottom: `1px solid ${sp.divider}`},
    td: {padding: `0 ${sp.space12}`},
    title: {border: 'none', background: 'transparent', color: sp.link, font: 'inherit', textAlign: 'left', cursor: 'pointer', padding: 0},
    link: {color: sp.link},
    muted: {color: sp.textSecondary},
} satisfies Record<string, React.CSSProperties>;

// A field that compares plain text, for columns whose shown text is already computed.
const TEXT: CardField = {id: '', label: '', kind: 'text', options: [], hidden: false};

const isWebAddress = (value: string) => (/^https?:\/\//i).test(value);

export default function CardTable({cardType, cards, users, onOpen}: Props) {
    const [filter, setFilter] = useState('');
    const [sort, setSort] = useState<{id: string; descending: boolean} | null>(null);

    const fields = useMemo(() => cardType.fields.filter((f) => !f.hidden), [cardType]);
    const columns = [
        {id: 'title', label: 'Title'},
        ...(cardType.stages.length > 0 ? [{id: 'stage', label: 'Stage'}] : []),
        ...fields.map((f) => ({id: f.id, label: f.label})),
    ];

    const rows = useMemo(() => cards.map((card) => {
        const text: Record<string, string> = {
            title: card.title,
            stage: cardType.stages.find((s) => s.id === card.stage_id)?.name ?? '',
        };
        for (const f of fields) {
            text[f.id] = cardValueText(f, card.values[f.id], users);
        }
        const shown = [text.title, text.stage, ...fields.map((f) => text[f.id])];
        return {card, text, search: shown.join('\n').toLowerCase()};
    }), [cards, cardType, fields, users]);

    const needle = filter.trim().toLowerCase();
    const visible = rows.filter((r) => r.search.includes(needle));
    const sorted = columns.find((c) => c.id === sort?.id);
    if (sort && sorted) {
        const by = fields.find((f) => f.id === sort.id)?.kind === 'number' ? {...TEXT, kind: 'number' as const} : TEXT;
        visible.sort((a, b) => compareCardValues(by, a.text[sort.id], b.text[sort.id], users, sort.descending));
    }

    const clickHeader = (id: string) => setSort({id, descending: sort?.id === id && !sort.descending});

    const ariaSort = (id: string) => {
        if (sort?.id !== id) {
            return 'none';
        }
        return sort.descending ? 'descending' : 'ascending';
    };

    const cell = (f: CardField, text: string) => {
        if (f.kind !== 'link' || !isWebAddress(text)) {
            return text;
        }
        return (

            // The plugin bundle cannot import the channels ExternalLink.
            // eslint-disable-next-line @mattermost/use-external-link
            <a
                href={text}
                target='_blank'
                rel='noopener noreferrer'
                style={styles.link}
            >
                {text}
            </a>
        );
    };

    return (
        <div style={styles.root}>
            <input
                type='search'
                aria-label='Filter cards'
                placeholder='Filter cards'
                value={filter}
                style={styles.filter}
                onChange={(e) => setFilter(e.target.value)}
            />
            <div style={styles.scroll}>
                <table style={styles.table}>
                    <thead>
                        <tr>
                            {columns.map((c) => (
                                <th
                                    key={c.id}
                                    scope='col'
                                    style={styles.th}
                                    aria-sort={ariaSort(c.id)}
                                >
                                    <button
                                        type='button'
                                        style={styles.sort}
                                        onClick={() => clickHeader(c.id)}
                                    >
                                        {c.label}
                                        {sort?.id === c.id && (
                                            <i
                                                aria-hidden='true'
                                                className={`icon icon-chevron-${sort.descending ? 'down' : 'up'}`}
                                            />
                                        )}
                                    </button>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map(({card, text}) => (
                            <tr
                                key={card.id}
                                style={styles.row}
                            >
                                <td style={styles.td}>
                                    <button
                                        type='button'
                                        style={styles.title}
                                        onClick={() => onOpen(card)}
                                    >
                                        {card.title}
                                    </button>
                                </td>
                                {cardType.stages.length > 0 && <td style={styles.td}>{text.stage}</td>}
                                {fields.map((f) => (
                                    <td
                                        key={f.id}
                                        style={styles.td}
                                    >
                                        {cell(f, text[f.id])}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {visible.length === 0 && <div style={styles.muted}>{cards.length === 0 ? 'No cards yet.' : 'No cards match the filter.'}</div>}
        </div>
    );
}
