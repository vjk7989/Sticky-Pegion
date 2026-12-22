// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H18.9 edge cases for the card field helpers (plan docs/plans/phase-3-h18-cards.md §3.3, §3.6).

import {cardFormFields, cardValueText, changedCardValues, compareCardValues} from './card_fields';

import type {CardField, CardFieldKind, TeamUser} from '../types';

const field = (kind: CardFieldKind, extra: Partial<CardField> = {}): CardField => ({id: `f-${kind}`, label: `The ${kind}`, kind, options: [], hidden: false, ...extra});
const user = (id: string, extra: Partial<TeamUser> = {}): TeamUser => ({id, username: id, first_name: '', last_name: '', nickname: '', position: '', ...extra});
const users = [user('u9', {first_name: 'Ann', last_name: 'Lee'}), user('u1', {nickname: 'Zed'}), user('u2')];
const choice = field('choice', {options: [{id: 'o1', label: 'Low'}, {id: 'o2', label: 'Medium'}, {id: 'o3', label: 'High'}]});
const KINDS: CardFieldKind[] = ['text', 'number', 'date', 'choice', 'yesno', 'person', 'link'];

const sorted = (f: CardField, values: Array<string | undefined>, descending = false) => {
    // Array.sort moves undefined last by itself, so the values are wrapped.
    return values.map((v) => ({v})).sort((a, b) => compareCardValues(f, a.v, b.v, users, descending)).map(({v}) => v);
};

describe('cardFormFields', () => {
    test('every kind keeps its id and label, in display order, with the exact control', () => {
        const fields = KINDS.map((k) => (k === 'choice' ? choice : field(k))).reverse();
        const none = {value: '', label: 'None'};
        expect(cardFormFields(fields, users)).toEqual([
            {key: 'f-link', label: 'The link', type: 'text', maxLength: 1000},
            {key: 'f-person', label: 'The person', type: 'select', options: [none, {value: 'u9', label: 'Ann Lee'}, {value: 'u1', label: 'Zed'}, {value: 'u2', label: 'u2'}]},
            {key: 'f-yesno', label: 'The yesno', type: 'select', options: [none, {value: 'yes', label: 'Yes'}, {value: 'no', label: 'No'}]},
            {key: 'f-choice', label: 'The choice', type: 'select', options: [none, {value: 'o1', label: 'Low'}, {value: 'o2', label: 'Medium'}, {value: 'o3', label: 'High'}]},
            {key: 'f-date', label: 'The date', type: 'date'},
            {key: 'f-number', label: 'The number', type: 'text'},
            {key: 'f-text', label: 'The text', type: 'textarea', maxLength: 1000},
        ]);
    });

    test('a former member is offered only in the field that stores that person, a member never twice', () => {
        const fields = [field('person', {id: 'a'}), field('person', {id: 'b'}), field('person', {id: 'c'})];
        const labels = cardFormFields(fields, users, {a: 'left', b: 'u1', c: ''}).map((f) => f.options!.map((o) => `${o.value}=${o.label}`));
        const team = ['=None', 'u9=Ann Lee', 'u1=Zed', 'u2=u2'];
        expect(labels).toEqual([[...team, 'left=Former member'], team, team]);
    });

    test('no fields, only hidden fields and an empty team', () => {
        expect(cardFormFields([], users)).toEqual([]);
        expect(cardFormFields(KINDS.map((k) => field(k, {hidden: true})), users, {'f-person': 'left'})).toEqual([]);
        expect(cardFormFields([field('person')], [])[0].options).toEqual([{value: '', label: 'None'}]);
    });

    test('building the form changes neither the fields nor the team list', () => {
        const before = JSON.stringify([choice, users]);
        cardFormFields([choice, field('person')], users, {'f-person': 'left'});
        expect(JSON.stringify([choice, users])).toBe(before);
    });
});

describe('cardValueText', () => {
    test.each(KINDS)('an absent or empty %s value shows nothing', (kind) => {
        expect(cardValueText(field(kind), undefined, users)).toBe('');
        expect(cardValueText(field(kind), '', users)).toBe('');
    });

    test('an id that no option or answer has shows nothing, never the id', () => {
        expect(cardValueText(choice, 'o9', users)).toBe('');
        expect(cardValueText(choice, 'Low', users)).toBe('');
        expect(cardValueText(field('yesno'), 'YES', users)).toBe('');
    });

    test('zero is a value and text is shown exactly as stored', () => {
        expect(cardValueText(field('number'), '0', users)).toBe('0');
        expect(cardValueText(field('number'), '1.500000', users)).toBe('1.500000');
        expect(cardValueText(field('text'), ' <b>a</b>\nb ', users)).toBe(' <b>a</b>\nb ');
        expect(cardValueText(field('yesno'), 'yes', users)).toBe('Yes');
    });

    test('a person shows by full name, else nickname, else username', () => {
        expect(['u9', 'u1', 'u2', 'u'].map((id) => cardValueText(field('person'), id, users))).toEqual(['Ann Lee', 'Zed', 'u2', 'Former member']);
    });
});

describe('changedCardValues', () => {
    const fields = [...KINDS.map((k) => field(k)), field('text', {id: 'secret', hidden: true})];

    test('absent, undefined and empty are the same: nothing to send', () => {
        expect(changedCardValues(fields, {}, {})).toEqual({});
        expect(changedCardValues(fields, {'f-text': ''}, {})).toEqual({});
        expect(changedCardValues(fields, {}, {'f-text': '', 'f-date': undefined as unknown as string})).toEqual({});
    });

    test('a set, a changed and a cleared value are sent; hidden and unknown keys never are', () => {
        const before = {'f-number': '1', 'f-yesno': 'yes', 'f-person': 'left', secret: 'x'};
        const after = {'f-text': 'new', 'f-number': '1.0', 'f-yesno': '', 'f-person': 'left', secret: '', other: 'y'};
        expect(changedCardValues(fields, before, after)).toEqual({'f-text': 'new', 'f-number': '1.0', 'f-yesno': ''});
    });

    test('a key missing afterwards clears the value', () => {
        expect(changedCardValues(fields, {'f-link': 'https://a'}, {})).toEqual({'f-link': ''});
    });
});

describe('compareCardValues', () => {
    test('numbers with signs, fractions and different numbers of decimals sort by value', () => {
        const values = ['10', '2', '0', '-0.5', '0.5', '-10', '-2', '0.05', '-0.000001', '1.1', '1.09'];
        const ascending = ['-10', '-2', '-0.5', '-0.000001', '0', '0.05', '0.5', '1.09', '1.1', '2', '10'];
        expect(sorted(field('number'), values)).toEqual(ascending);
        expect(sorted(field('number'), values, true)).toEqual([...ascending].reverse());
    });

    test('the last of 6 decimals still counts beside 15 digits, on both sides of zero', () => {
        const big = '999999999999999.99999';
        expect(sorted(field('number'), [`${big}9`, `${big}8`, `-${big}8`, `-${big}9`])).toEqual([`-${big}9`, `-${big}8`, `${big}8`, `${big}9`]);
    });

    test.each([['1', '1.000000'], ['-0', '0'], ['007', '7'], ['-0.5', '-0.50']])('the numbers %s and %s are equal in both directions', (a, b) => {
        for (const [x, y] of [[a, b], [b, a]]) {
            expect(Math.abs(compareCardValues(field('number'), x, y, users))).toBe(0);
            expect(Math.abs(compareCardValues(field('number'), x, y, users, true))).toBe(0);
        }
    });

    test.each<[CardFieldKind, string]>([['text', 'a'], ['number', '-5'], ['date', '2026-01-02'], ['choice', 'o1'], ['yesno', 'no'], ['person', 'u1'], ['link', 'https://a']])('empty and undefined %s values come last in both directions', (kind, value) => {
        const f = kind === 'choice' ? choice : field(kind);
        for (const descending of [false, true]) {
            expect(sorted(f, [undefined, '', value], descending)).toEqual([value, undefined, '']);
            expect(Math.abs(compareCardValues(f, undefined, '', users, descending))).toBe(0);
            expect(compareCardValues(f, value, undefined, users, descending)).toBeLessThan(0);
            expect(compareCardValues(f, undefined, value, users, descending)).toBeGreaterThan(0);
        }
    });

    test('an option that no longer exists sorts with the empty values', () => {
        expect(sorted(choice, ['gone', 'o1'], true)).toEqual(['o1', 'gone']);
    });

    test('choices, answers and people sort by the shown text, not by id or list order', () => {
        expect(sorted(choice, ['o1', 'o2', 'o3'])).toEqual(['o3', 'o1', 'o2']);
        expect(sorted(field('yesno'), ['yes', 'no'])).toEqual(['no', 'yes']);
        expect(sorted(field('person'), ['u1', 'left', 'u9', 'u2'])).toEqual(['u9', 'left', 'u2', 'u1']);
        expect(sorted(field('person'), ['u1', 'left', 'u9', 'u2'], true)).toEqual(['u1', 'u2', 'left', 'u9']);
    });

    test('text sorts as people read it: letters before their case, digits as text', () => {
        expect(sorted(field('text'), ['cherry', 'Banana', 'apple'])).toEqual(['apple', 'Banana', 'cherry']);
        expect(sorted(field('text'), ['2', '10'])).toEqual(['10', '2']);
    });

    test('dates sort by day across months and years', () => {
        expect(sorted(field('date'), ['2026-02-01', '2025-12-31', '2026-01-31'], true)).toEqual(['2026-02-01', '2026-01-31', '2025-12-31']);
    });
});
