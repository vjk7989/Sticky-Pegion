// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H18.12 edge cases for the card table (plan docs/plans/phase-3-h18-cards.md §3.6).

import {fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import * as cardFields from './card_fields';
import CardTable from './card_table';

import type {Card, CardField, CardFieldKind, CardType, TeamUser} from '../types';

// Counts the texts the table works out; the helpers themselves are the real ones.
jest.mock('./card_fields', () => {
    const actual = jest.requireActual('./card_fields');
    return {...actual, cardValueText: jest.fn(actual.cardValueText)};
});
const valueText = cardFields.cardValueText as jest.Mock;

const field = (id: string, label: string, kind: CardFieldKind, over: Partial<CardField> = {}): CardField => ({id, label, kind, options: [], hidden: false, ...over});
const fields = [
    field('ft', 'Note', 'text'),
    field('fn', 'Price', 'number'),
    field('fd', 'Due', 'date'),
    field('fc', 'Level', 'choice', {options: [{id: 'o1', label: 'Low'}, {id: 'o2', label: 'Medium'}, {id: 'o3', label: 'High'}]}),
    field('fy', 'Paid', 'yesno'),
    field('fp', 'Owner', 'person'),
    field('fl', 'Site', 'link'),
];
const cardType = (over: Partial<CardType> = {}): CardType => ({id: 'ct', team_id: 't', name: 'Leases', fields, stages: [{id: 's1', name: 'New'}, {id: 's2', name: 'Checked'}], version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const card = (title: string, values: Record<string, string> = {}, over: Partial<Card> = {}): Card => ({id: `id-${title}`, type_id: 'ct', team_id: 't', title, stage_id: 's1', values, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const user = (id: string, first: string): TeamUser => ({id, username: `${id}-name`, first_name: first, last_name: 'Lee', nickname: '', position: ''});
const users = [user('u1', 'Zoe'), user('u2', 'Ann')];

function show(cards: Card[], type = cardType(), team = users) {
    const onOpen = jest.fn();
    const ui = (c: Card[], t: CardType, u: TeamUser[]) => (
        <CardTable
            cardType={t}
            cards={c}
            users={u}
            onOpen={onOpen}
        />
    );
    const {container, rerender} = render(ui(cards, type, team));
    return {container, onOpen, update: (c: Card[], t = type, u = team) => rerender(ui(c, t, u))};
}

const rows = () => Array.from(document.querySelectorAll('tbody tr'));
const titles = () => rows().map((r) => r.querySelector('td')!.textContent);
const cells = (row = 0) => Array.from(rows()[row].querySelectorAll('td')).map((td) => td.textContent);
const headers = () => Array.from(document.querySelectorAll('thead th'));
const sortBy = (label: string) => fireEvent.click(headers().find((h) => h.textContent === label)!.querySelector('button')!);
const filter = (value: string) => fireEvent.change(screen.getByLabelText('Filter cards'), {target: {value}});

beforeEach(() => valueText.mockClear());

describe('sorting', () => {
    // Equal stages and answers keep the order the cards came in, whichever the direction.
    test.each<[string, string[], string[]]>([
        ['Title', ['a', 'B', 'c'], ['c', 'B', 'a']],
        ['Stage', ['B', 'a', 'c'], ['c', 'B', 'a']],
        ['Note', ['c', 'B', 'a'], ['a', 'B', 'c']],
        ['Price', ['B', 'a', 'c'], ['c', 'a', 'B']],
        ['Due', ['c', 'a', 'B'], ['B', 'a', 'c']],
        ['Level', ['B', 'c', 'a'], ['a', 'c', 'B']],
        ['Paid', ['c', 'B', 'a'], ['B', 'a', 'c']],
        ['Owner', ['c', 'B', 'a'], ['a', 'B', 'c']],
        ['Site', ['a', 'c', 'B'], ['B', 'c', 'a']],
    ])('by %s: the shown text up, then down', (label, ascending, descending) => {
        show([
            card('B', {ft: 'Beta', fn: '-10', fd: '2026-12-01', fc: 'o3', fy: 'yes', fp: 'left', fl: 'https://c'}, {stage_id: 's2'}),
            card('a', {ft: 'gamma', fn: '-9.5', fd: '2026-02-10', fc: 'o2', fy: 'yes', fp: 'u1', fl: 'http://a'}, {stage_id: 's2'}),
            card('c', {ft: 'alpha', fn: '100', fd: '2025-12-31', fc: 'o1', fy: 'no', fp: 'u2', fl: 'https://b'}),
        ]);
        expect(titles()).toEqual(['B', 'a', 'c']);
        for (const order of [ascending, descending, ascending]) {
            sortBy(label);
            expect(titles()).toEqual(order);
        }
    });

    test.each(fields.map((f) => [f.label, f.id]))('by %s: cards without a value stay last both ways, in their own order', (label, id) => {
        const value = {ft: 'x', fn: '0', fd: '2026-01-01', fc: 'o1', fy: 'no', fp: 'u1', fl: 'https://x'}[id]!;
        show([card('E1'), card('E2', {[id]: ''}), card('V', {[id]: value})]);
        sortBy(label);
        expect(titles()).toEqual(['V', 'E1', 'E2']);
        sortBy(label);
        expect(titles()).toEqual(['V', 'E1', 'E2']);
    });

    test('aria-sort is on one column at a time and a new column starts upwards', () => {
        show([card('A', {fn: '1'}), card('B', {fn: '2'})]);
        const state = () => headers().map((h) => h.getAttribute('aria-sort'));
        const only = (i: number, value: string) => headers().map((_, j) => (i === j ? value : 'none'));
        expect(state()).toEqual(only(-1, ''));
        sortBy('Price');
        expect(state()).toEqual(only(3, 'ascending'));
        sortBy('Price');
        expect(state()).toEqual(only(3, 'descending'));
        expect(titles()).toEqual(['B', 'A']);
        sortBy('Title');
        expect(state()).toEqual(only(0, 'ascending'));
        expect(titles()).toEqual(['A', 'B']);
        sortBy('Price');
        expect(state()).toEqual(only(3, 'ascending'));
    });

    test('new cards are placed in the chosen order, and the given list is not reordered', () => {
        const cards = [card('C'), card('A')];
        const {update} = show(cards);
        sortBy('Title');
        expect(titles()).toEqual(['A', 'C']);
        expect(cards.map((c) => c.title)).toEqual(['C', 'A']);
        update([...cards, card('B')]);
        expect(titles()).toEqual(['A', 'B', 'C']);
    });

    test('hiding the sorted field goes back to the given order', () => {
        const cards = [card('A', {fn: '2'}), card('B', {fn: '1'})];
        const {update} = show(cards);
        sortBy('Price');
        expect(titles()).toEqual(['B', 'A']);
        update(cards, cardType({fields: fields.map((f) => ({...f, hidden: f.id === 'fn'}))}));
        expect(titles()).toEqual(['A', 'B']);
        expect(headers().map((h) => h.textContent)).not.toContain('Price');
    });
});

describe('the filter', () => {
    const cards = [
        card('Lease one', {ft: 'Zebra', fn: '1500.5', fd: '2026-03-04', fc: 'o2', fy: 'yes', fp: 'u2', fl: 'https://Example.com/x'}),
        card('Lease two', {fp: 'left', fy: 'no'}, {stage_id: 's2'}),
    ];

    test.each([
        ['LEASE ONE', 1], ['zebra', 1], ['1500.5', 1], ['2026-03', 1], ['medium', 1], ['yes', 1], ['ann lee', 1], ['example.COM', 1], ['new', 1],
        ['  zebra  ', 1], ['former', 1], ['checked', 1], ['lease', 2], ['', 2], ['   ', 2],
        ['.', 1], ['*', 0], ['(', 0], ['\\', 0],
        ['o2', 0], ['u2', 0], ['s2', 0], ['left', 0], ['id-lease', 0], ['fp', 0], ['u2-name', 0], ['undefined', 0], ['none', 0],
    ])('%j matches %d of the shown rows', (text, count) => {
        show(cards);
        filter(text);
        expect(rows()).toHaveLength(count);
    });

    test('does not match across two cells', () => {
        show(cards);
        filter('zebra1500');
        expect(rows()).toHaveLength(0);
        filter('new zebra');
        expect(rows()).toHaveLength(0);
    });

    test('keeps the sort, combines with it and shows all again when cleared', () => {
        show([card('B1'), card('X'), card('A1')]);
        sortBy('Title');
        filter('1');
        expect(titles()).toEqual(['A1', 'B1']);
        sortBy('Title');
        expect(titles()).toEqual(['B1', 'A1']);
        filter('');
        expect(titles()).toEqual(['X', 'B1', 'A1']);
    });

    test('says whether there are no cards or no matches', () => {
        const {update} = show([]);
        expect(screen.getByText('No cards yet.')).toBeTruthy();
        filter('x');
        expect(screen.getByText('No cards yet.')).toBeTruthy();
        update([card('A')]);
        expect(screen.getByText('No cards match the filter.')).toBeTruthy();
        filter('a');
        expect(screen.queryByText(/^No cards/)).toBeNull();
    });
});

describe('columns', () => {
    test('a hidden field gives no column, cell or filter match, even if a value came along', () => {
        show([card('A', {ft: 'hush', fn: '7'})], cardType({fields: fields.slice(0, 2).map((f) => ({...f, hidden: f.id === 'ft'}))}));
        expect(headers().map((h) => h.textContent)).toEqual(['Title', 'Stage', 'Price']);
        expect(cells()).toEqual(['A', 'New', '7']);
        filter('hush');
        expect(rows()).toHaveLength(0);
    });

    test('a type without stages has no stage column; without fields only the title', () => {
        show([card('A', {}, {stage_id: ''})], cardType({fields: [], stages: []}));
        expect(headers().map((h) => h.textContent)).toEqual(['Title']);
        expect(cells()).toEqual(['A']);
    });

    test('unknown stages and options show nothing, a former member shows as such', () => {
        const {container} = show([card('A', {fc: 'gone-option', fp: 'gone-user'}, {stage_id: 'gone-stage'})]);
        expect(cells()).toEqual(['A', '', '', '', '', '', '', 'Former member', '']);
        expect(container.textContent).not.toContain('gone');
    });

    test('names appear once the team list has loaded, and renamed options at once', () => {
        const cards = [card('A', {fp: 'u2', fc: 'o1'})];
        const {update} = show(cards, cardType(), []);
        expect(cells()).toContain('Former member');
        update(cards, cardType(), users);
        expect(cells()).toContain('Ann Lee');
        update(cards, cardType({fields: fields.map((f) => ({...f, options: f.options.map((o) => ({...o, label: `${o.label}!`}))}))}));
        expect(cells()).toContain('Low!');
        filter('low!');
        expect(rows()).toHaveLength(1);
    });

    test('opening passes the card of that row after sorting, also with equal titles', () => {
        const twins = [card('Twin', {fn: '2'}, {id: 'x1'}), card('Twin', {fn: '1'}, {id: 'x2'})];
        const {onOpen} = show(twins);
        sortBy('Price');
        fireEvent.click(rows()[0].querySelector('button')!);
        expect(onOpen.mock.calls).toEqual([[twins[1]]]);
        expect(onOpen.mock.calls[0][0]).toBe(twins[1]);
    });
});

describe('links', () => {
    test.each(['http://a.example', 'https://a.example/x?y=1&z=2#q', 'HTTPS://A.EXAMPLE', 'https://a.example/"><img src=x onerror=alert(1)>'])('%s is a link to exactly that address in a new tab', (address) => {
        const {container} = show([card('A', {fl: address})]);
        const links = container.querySelectorAll('a');
        expect(links).toHaveLength(1);
        expect([links[0].getAttribute('href'), links[0].textContent, links[0].target, links[0].rel]).toEqual([address, address, '_blank', 'noopener noreferrer']);
        expect(container.querySelector('img')).toBeNull();
    });

    /* eslint-disable no-script-url */
    test.each([
        'javascript:alert(1)', 'JavaScript:alert(1)', 'javascript:alert(1)//https://a.example', 'javascript:alert(1)\nhttps://a.example',
        'data:text/html,<script>alert(1)</script>', 'vbscript:x', 'file:///c:/x', 'ftp://a.example', '//a.example', '/local', 'a.example', 'https:a.example', 'xhttps://a.example', 'just text',
    ])('%j stays plain text', (value) => {
        const {container} = show([card('A', {fl: value})]);
        expect(container.querySelector('a, script')).toBeNull();
        expect(cells()[8]).toBe(value);
    });
    /* eslint-enable no-script-url */

    test('an address in a text field or a title is not a link', () => {
        const {container} = show([card('https://a.example', {ft: 'https://b.example'})]);
        expect(container.querySelector('a')).toBeNull();
    });
});

test('script-like titles, values, labels and stages are shown as text', () => {
    const evil = '<img src=x onerror="alert(1)">';
    const type = cardType({fields: [field('ft', evil, 'text')], stages: [{id: 's1', name: evil}]});
    const {container} = show([card(evil, {ft: evil})], type);
    expect(headers().map((h) => h.textContent)).toEqual(['Title', 'Stage', evil]);
    expect(cells()).toEqual([evil, evil, evil]);
    expect(container.querySelector('img')).toBeNull();
});

test('2,000 cards: all are listed, and sorting and filtering do not work out the texts again', () => {
    const cards = Array.from({length: 2000}, (_, i) => card(`C${i}`, {fn: String((i * 7) % 2000), fp: 'u1'}));
    show(cards, cardType({fields: [fields[1], fields[5]]}));
    expect(rows()).toHaveLength(2000);
    expect(valueText.mock.calls.length).toBeLessThanOrEqual(4000);
    valueText.mockClear();
    sortBy('Price');
    expect(cells(0)[2]).toBe('0');
    expect(cells(1999)[2]).toBe('1999');
    sortBy('Price');
    expect(cells(0)[2]).toBe('1999');
    sortBy('Owner');
    filter('c1999');
    expect(titles()).toEqual(['C1999']);
    expect(valueText).not.toHaveBeenCalled();
});
