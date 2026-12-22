// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import CardTable from './card_table';

import type {Card, CardType} from '../types';

const cardType: CardType = {
    id: 'ct',
    team_id: 't',
    name: 'Leases',
    fields: [
        {id: 'n', label: 'Price', kind: 'number', options: [], hidden: false},
        {id: 'c', label: 'Colour', kind: 'choice', options: [{id: 'opt1', label: 'Red'}], hidden: false},
        {id: 'l', label: 'Site', kind: 'link', options: [], hidden: false},
        {id: 'h', label: 'Secret', kind: 'text', options: [], hidden: true},
    ],
    stages: [{id: 's1', name: 'Checked'}],
    version: 1,
    created_by: 'u',
    updated_by: 'u',
    create_at: 1,
    update_at: 1,
};

const card = (id: string, values: Record<string, string>): Card => ({id, type_id: 'ct', team_id: 't', title: `Card ${id}`, stage_id: 's1', values, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});
const cards = [
    card('a', {n: '10', c: 'opt1', l: 'https://example.com', h: 'hush'}),
    // eslint-disable-next-line no-script-url
    card('b', {l: 'javascript:alert(1)'}),
    card('c', {n: '2'}),
];

const titles = () => screen.queryAllByRole('button', {name: /^Card /}).map((b) => b.textContent);
const filter = (value: string) => fireEvent.change(screen.getByLabelText('Filter cards'), {target: {value}});

function show() {
    const onOpen = jest.fn();
    render(
        <CardTable
            cardType={cardType}
            cards={cards}
            users={[]}
            onOpen={onOpen}
        />,
    );
    return onOpen;
}

test('sorts from the headers with aria-sort, empty values last, and opens from the title', () => {
    const onOpen = show();
    const header = () => screen.getByRole('columnheader', {name: 'Price'});
    expect(header().getAttribute('aria-sort')).toBe('none');
    fireEvent.click(screen.getByRole('button', {name: 'Price'}));
    expect(header().getAttribute('aria-sort')).toBe('ascending');
    expect(titles()).toEqual(['Card c', 'Card a', 'Card b']);
    fireEvent.click(screen.getByRole('button', {name: 'Price'}));
    expect(header().getAttribute('aria-sort')).toBe('descending');
    expect(titles()).toEqual(['Card a', 'Card c', 'Card b']);
    fireEvent.click(screen.getByRole('button', {name: 'Card b'}));
    expect(onOpen).toHaveBeenCalledWith(cards[1]);
});

test('the filter matches shown text, not ids, and says when nothing matches', () => {
    show();
    filter('red');
    expect(titles()).toEqual(['Card a']);
    filter('opt1');
    expect(titles()).toEqual([]);
    expect(screen.getByText('No cards match the filter.')).toBeTruthy();
});

test('only web addresses are links and hidden fields never appear', () => {
    show();
    const links = screen.getAllByRole('link');
    expect(links.map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])).toEqual([['https://example.com', '_blank', 'noopener noreferrer']]);
    // eslint-disable-next-line no-script-url
    expect(screen.getByText('javascript:alert(1)')).toBeTruthy();
    expect(screen.queryByText('Secret')).toBeNull();
    expect(screen.queryByText('hush')).toBeNull();
});
