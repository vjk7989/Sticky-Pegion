// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H18.12 edge cases for the card board (plan docs/plans/phase-3-h18-cards.md §3.6).

import {fireEvent, render, screen, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import CardBoard from './card_board';

import type {Card, CardStage, CardType} from '../types';

const stages: CardStage[] = [{id: 's2', name: 'Zulu'}, {id: 's1', name: 'Alpha'}, {id: 's3', name: 'Mike'}];
const cardType = (over: Partial<CardType> = {}): CardType => ({
    id: 'ct',
    team_id: 't',
    name: 'Leases',
    fields: [{id: 'f1', label: 'Note', kind: 'text', options: [], hidden: false}],
    stages,
    version: 1,
    created_by: 'u',
    updated_by: 'u',
    create_at: 1,
    update_at: 1,
    ...over,
});
const card = (title: string, stageId: string, over: Partial<Card> = {}): Card => ({id: `id-${title}`, type_id: 'ct', team_id: 't', title, stage_id: stageId, values: {f1: 'a note'}, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});

function show(cards: Card[], type = cardType()) {
    const onOpen = jest.fn();
    const onMove = jest.fn();
    const ui = (c: Card[]) => (
        <CardBoard
            cardType={type}
            cards={c}
            onOpen={onOpen}
            onMove={onMove}
        />
    );
    const {container, rerender} = render(ui(cards));
    return {container, onOpen, onMove, update: (c: Card[]) => rerender(ui(c))};
}

// The browser's drag data, shared by the events of one drag.
function transfer(data: Record<string, string> = {}) {
    const store = {...data};
    return {
        get types() {
            return Object.keys(store);
        },
        setData: (type: string, value: string) => {
            store[type] = value;
        },
        getData: (type: string) => store[type] ?? '',
    };
}

const column = (name: string) => screen.getByRole('region', {name});
const button = (title: string) => screen.getByRole('button', {name: title});
const cardsIn = (name: string) => within(column(name)).queryAllByRole('button').map((b) => b.textContent);

test('columns follow the stage order, not the name; cards keep their order and only the title shows', () => {
    const {container} = show([card('B', 's1'), card('A', 's1'), card('C', 's2')]);
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Zulu', 'Alpha', 'Mike']);
    expect(container.textContent).toBe('Zulu1CAlpha2BAMike0');
    expect(button('B').textContent).toBe('B');
});

test('a card with an unknown or no stage is in no column, is not counted and does not break the others', () => {
    const {container} = show([card('Lost', 'gone'), card('None', ''), card('A', 's1')]);
    expect(container.textContent).toBe('Zulu0Alpha1AMike0');
});

test('no cards, and no stages', () => {
    expect(show([]).container.textContent).toBe('Zulu0Alpha0Mike0');
    expect(show([card('A', '')], cardType({stages: []})).container.textContent).toBe('');
});

describe('dragging', () => {
    test('a drop on another column moves that card, even between cards with equal titles', () => {
        const twins = [card('Twin', 's1', {id: 'x1'}), card('Twin', 's1', {id: 'x2'})];
        const {onMove, onOpen} = show(twins);
        const dataTransfer = transfer();
        fireEvent.dragStart(within(column('Alpha')).getAllByRole('button')[1], {dataTransfer});
        expect(fireEvent.dragOver(column('Mike'), {dataTransfer})).toBe(false);
        fireEvent.drop(column('Mike'), {dataTransfer});
        expect(onMove.mock.calls).toEqual([[twins[1], 's3']]);
        expect(onOpen).not.toHaveBeenCalled();
    });

    test('a drop on a card inside another column counts for that column, once', () => {
        const cards = [card('A', 's1'), card('C', 's2')];
        const {onMove} = show(cards);
        fireEvent.dragStart(button('A'));
        fireEvent.drop(button('C'));
        expect(onMove.mock.calls).toEqual([[cards[0], 's2']]);
    });

    test('a drop on the own column, on the card itself or outside the board sends nothing', () => {
        const {onMove, container} = show([card('A', 's1'), card('B', 's1')]);
        for (const target of [column('Alpha'), button('A'), button('B'), container]) {
            const dataTransfer = transfer();
            fireEvent.dragStart(button('A'), {dataTransfer});
            fireEvent.drop(target, {dataTransfer});
            fireEvent.dragEnd(button('A'), {dataTransfer});
        }
        expect(onMove).not.toHaveBeenCalled();
    });

    test('after a drag that ended outside, a later drop of something else does not move the old card', () => {
        const {onMove} = show([card('A', 's1')]);
        fireEvent.dragStart(button('A'), {dataTransfer: transfer()});
        fireEvent.dragEnd(button('A'));
        const file = transfer({Files: ''});
        expect(fireEvent.dragOver(column('Mike'), {dataTransfer: file})).toBe(true);
        fireEvent.drop(column('Mike'), {dataTransfer: file});
        expect(onMove).not.toHaveBeenCalled();
    });

    test('text that is not a card of this board is not a card', () => {
        const {onMove} = show([card('A', 's1')]);
        fireEvent.drop(column('Mike'), {dataTransfer: transfer({'text/plain': 'id-A'})});
        fireEvent.drop(column('Mike'), {dataTransfer: transfer({'application/x-wb-card': 'id-other'})});
        expect(onMove).not.toHaveBeenCalled();
    });

    test('two drags in a row each move their own card, from where it is now', () => {
        const [a, b] = [card('A', 's1'), card('B', 's1')];
        const {onMove, update} = show([a, b]);
        fireEvent.dragStart(button('A'), {dataTransfer: transfer()});
        fireEvent.drop(column('Zulu'));
        const moved = {...a, stage_id: 's2'};
        update([moved, b]);
        expect(cardsIn('Zulu')).toEqual(['A']);
        fireEvent.dragStart(button('B'), {dataTransfer: transfer()});
        fireEvent.drop(column('Zulu'));
        fireEvent.dragStart(button('A'), {dataTransfer: transfer()});
        fireEvent.drop(column('Zulu'));
        fireEvent.dragStart(button('A'), {dataTransfer: transfer()});
        fireEvent.drop(column('Alpha'));
        expect(onMove.mock.calls).toEqual([[a, 's2'], [b, 's2'], [moved, 's1']]);
    });

    test('a second drop without a new drag moves nothing', () => {
        const {onMove} = show([card('A', 's1')]);
        fireEvent.dragStart(button('A'));
        fireEvent.drop(column('Zulu'));
        fireEvent.drop(column('Mike'));
        expect(onMove).toHaveBeenCalledTimes(1);
    });

    test('only the column under the card is marked, and none after leaving, dropping or giving up', () => {
        show([card('A', 's1')]);
        const marked = () => screen.getAllByRole('region').filter((r) => r.style.outline).map((r) => r.getAttribute('aria-label'));
        fireEvent.dragStart(button('A'));
        expect(marked()).toEqual([]);
        fireEvent.dragOver(column('Zulu'));
        expect(marked()).toEqual(['Zulu']);
        fireEvent.dragOver(column('Mike'));
        fireEvent.dragLeave(column('Zulu'));
        expect(marked()).toEqual(['Mike']);
        fireEvent.dragLeave(column('Mike'));
        expect(marked()).toEqual([]);
        fireEvent.dragOver(column('Mike'));
        fireEvent.dragEnd(button('A'));
        expect(marked()).toEqual([]);
        fireEvent.dragStart(button('A'));
        fireEvent.dragOver(column('Mike'));
        fireEvent.drop(column('Mike'));
        expect(marked()).toEqual([]);
    });

    test('a card deleted while it is dragged is not moved', () => {
        const {onMove, update} = show([card('A', 's1'), card('B', 's1')]);
        fireEvent.dragStart(button('A'));
        update([card('B', 's1')]);
        fireEvent.drop(column('Mike'));
        expect(onMove).not.toHaveBeenCalled();
    });

    test('every card can be dragged', () => {
        show([card('A', 's1'), card('B', 's2')]);
        expect(screen.getAllByRole('button').map((b) => b.getAttribute('draggable'))).toEqual(['true', 'true']);
    });
});

test('Tab goes from card to card by column; Enter and Space open the focused one', async () => {
    const user = userEvent.setup();
    const cards = [card('A', 's1'), card('C', 's2')];
    const {onOpen, onMove} = show(cards);
    await user.tab();
    expect(document.activeElement).toBe(button('C'));
    await user.keyboard('{Enter}');
    await user.tab();
    await user.keyboard(' ');
    expect(onOpen.mock.calls).toEqual([[cards[1]], [cards[0]]]);
    expect(onMove).not.toHaveBeenCalled();
});

test('script-like titles and stage names are shown as text', () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    const {container} = show([card(evil, 's')], cardType({stages: [{id: 's', name: evil}]}));
    expect(container.textContent).toBe(`${evil}1${evil}`);
    expect(container.querySelector('img, script')).toBeNull();
});
