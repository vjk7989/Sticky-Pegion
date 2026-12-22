// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CardBoard from './card_board';

import type {Card, CardType} from '../types';

const cardType: CardType = {id: 'ct', team_id: 't', name: 'Leases', fields: [], stages: [{id: 's1', name: 'New'}, {id: 's2', name: 'Done'}], version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1};
const card: Card = {id: 'c1', type_id: 'ct', team_id: 't', title: 'Lease', stage_id: 's1', values: {}, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1};

test('one column per stage with its count; a drop moves only to another column; click opens', () => {
    const onOpen = jest.fn();
    const onMove = jest.fn();
    render(
        <CardBoard
            cardType={cardType}
            cards={[card]}
            onOpen={onOpen}
            onMove={onMove}
        />,
    );
    const [first, second] = [screen.getByRole('region', {name: 'New'}), screen.getByRole('region', {name: 'Done'})];
    expect(first.textContent).toBe('New1Lease');
    expect(second.textContent).toBe('Done0');
    const button = within(first).getByRole('button', {name: 'Lease'});

    fireEvent.dragStart(button);
    fireEvent.drop(first);
    expect(onMove).not.toHaveBeenCalled();

    fireEvent.dragStart(button);
    fireEvent.drop(second);
    expect(onMove.mock.calls).toEqual([[card, 's2']]);

    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith(card);
});
