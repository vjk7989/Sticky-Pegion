// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';

import {sp} from '../style_tokens';
import type {Card, CardType} from '../types';

type Props = {
    cardType: CardType;
    cards: Card[];
    onOpen: (card: Card) => void;
    onMove: (card: Card, stageId: string) => void;
};

const DRAG_TYPE = 'application/x-wb-card';

const styles = {
    board: {display: 'flex', gap: sp.space8, alignItems: 'flex-start', overflowX: 'auto', paddingBottom: sp.space12, color: sp.text},
    column: {width: 280, flexShrink: 0, borderRadius: sp.radius4, padding: sp.space4, background: sp.hover},
    over: {outline: `2px dashed ${sp.primary}`},
    header: {display: 'flex', alignItems: 'center', gap: sp.space8, height: sp.controlHeight32, padding: `0 ${sp.space6}`, fontSize: sp.fontSize14, fontWeight: 600, color: sp.text},
    count: {fontSize: sp.fontSize12, color: sp.textTertiary},
    card: {display: 'block', width: '100%', margin: `${sp.space4} 0`, padding: sp.space12, borderRadius: sp.radius8, border: `1px solid ${sp.border}`, background: sp.panelBg, color: sp.text, font: 'inherit', textAlign: 'left', cursor: 'pointer'},
} satisfies Record<string, React.CSSProperties>;

export default function CardBoard({cardType, cards, onOpen, onMove}: Props) {
    const [dragId, setDragId] = useState('');
    const [overId, setOverId] = useState('');

    return (
        <div style={styles.board}>
            {cardType.stages.map((stage) => {
                const items = cards.filter((c) => c.stage_id === stage.id);
                return (
                    <section
                        key={stage.id}
                        aria-label={stage.name}
                        style={{...styles.column, ...(overId === stage.id ? styles.over : {})}}
                        onDragOver={(e) => {
                            if (dragId || e.dataTransfer?.types?.includes(DRAG_TYPE)) {
                                e.preventDefault();
                                setOverId(stage.id);
                            }
                        }}
                        onDragLeave={() => setOverId((cur) => (cur === stage.id ? '' : cur))}
                        onDrop={(e) => {
                            e.preventDefault();
                            setOverId('');
                            const id = dragId || e.dataTransfer?.getData(DRAG_TYPE);
                            setDragId('');
                            const card = cards.find((c) => c.id === id);
                            if (card && card.stage_id !== stage.id) {
                                onMove(card, stage.id);
                            }
                        }}
                    >
                        <div style={styles.header}>
                            <span>{stage.name}</span>
                            <span style={styles.count}>{items.length}</span>
                        </div>
                        {items.map((c) => (
                            <button
                                type='button'
                                key={c.id}
                                draggable={true}
                                style={styles.card}
                                onDragStart={(e) => {
                                    setDragId(c.id);
                                    e.dataTransfer?.setData(DRAG_TYPE, c.id);
                                    e.dataTransfer?.setData('text/plain', c.id);
                                }}
                                onDragEnd={() => {
                                    setDragId('');
                                    setOverId('');
                                }}
                                onClick={() => onOpen(c)}
                            >
                                {c.title}
                            </button>
                        ))}
                    </section>
                );
            })}
        </div>
    );
}
