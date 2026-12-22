// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {cardFormFields, cardValueText, changedCardValues, compareCardValues} from './card_fields';

import type {CardField, CardFieldKind, TeamUser} from '../types';

const field = (kind: CardFieldKind, extra: Partial<CardField> = {}): CardField => ({id: kind, label: kind, kind, options: [], hidden: false, ...extra});
const users: TeamUser[] = [{id: 'u1', username: 'ann', first_name: 'Ann', last_name: 'Lee', nickname: '', position: ''}];
const choice = field('choice', {options: [{id: 'o1', label: 'Red'}]});
const all = [field('text'), field('number'), field('date'), choice, field('yesno'), field('person'), field('link')];

test('all seven kinds map to a form field and hidden fields are left out', () => {
    const fields = cardFormFields([...all, field('text', {id: 'gone', hidden: true})], users, {person: 'left'});
    expect(fields.map((f) => [f.key, f.type])).toEqual([
        ['text', 'textarea'], ['number', 'text'], ['date', 'date'], ['choice', 'select'], ['yesno', 'select'], ['person', 'select'], ['link', 'text'],
    ]);
    expect(fields[3].options).toEqual([{value: '', label: 'None'}, {value: 'o1', label: 'Red'}]);
    expect(fields[5].options).toEqual([{value: '', label: 'None'}, {value: 'u1', label: 'Ann Lee'}, {value: 'left', label: 'Former member'}]);
});

test('display text for all seven kinds', () => {
    const values = ['a note', '1.5', '2026-01-02', 'o1', 'no', 'u1', 'https://example.com'];
    expect(all.map((f, i) => cardValueText(f, values[i], users))).toEqual(['a note', '1.5', '2026-01-02', 'Red', 'No', 'Ann Lee', 'https://example.com']);
    expect(cardValueText(choice, 'unknown', users)).toBe('');
    expect(cardValueText(field('person'), 'left', users)).toBe('Former member');
    expect(cardValueText(field('number'), undefined, users)).toBe('');
});

test('only changed visible fields are returned, with an empty string for a cleared one', () => {
    const fields = [field('text'), field('number'), field('date'), field('link', {hidden: true})];
    expect(changedCardValues(fields, {text: 'a', number: '1'}, {text: 'a', number: '', date: '', link: 'x', title: 'T'})).toEqual({number: ''});
});

test('numbers sort by value without losing precision and empty values stay last', () => {
    const number = field('number');
    const sort = (values: string[], descending = false) => [...values].sort((a, b) => compareCardValues(number, a, b, users, descending));
    expect(sort(['10', '', '2', '-3.5'])).toEqual(['-3.5', '2', '10', '']);
    expect(sort(['10', '', '2', '-3.5'], true)).toEqual(['10', '2', '-3.5', '']);
    expect(sort(['999999999999999.000002', '999999999999999.000001'])).toEqual(['999999999999999.000001', '999999999999999.000002']);
});
