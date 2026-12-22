// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// H18.10 edge cases for the card type form (plan docs/plans/phase-3-h18-cards.md §3.2, §3.6).

import {act, fireEvent, render, screen, within} from '@testing-library/react';
import React from 'react';

import CardTypeForm from './card_type_form';

import * as client from '../client';
import type {CardField, CardFieldKind, CardStage, CardType} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), createCardType: jest.fn(), putCardType: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const field = (id: string, label: string, over: Partial<CardField> = {}): CardField => ({id, label, kind: 'text', options: [], hidden: false, ...over});
const cardType = (fields: CardField[], stages: CardStage[] = [], over: Partial<CardType> = {}): CardType => ({id: 'ct1', team_id: 't1', name: 'Laptops', fields, stages, version: 7, created_by: 'u1', updated_by: 'u1', create_at: 1, update_at: 1, ...over});
const many = <T, >(n: number, make: (i: number) => T) => Array.from({length: n}, (_, i) => make(i));

const saved = () => cardType([
    field('f1', 'Owner', {kind: 'person'}),
    field('f2', 'Colour', {kind: 'choice', options: [{id: 'o1', label: 'Red'}, {id: 'o2', label: 'Blue'}], hidden: true}),
    field('f3', 'Price', {kind: 'number'}),
], [{id: 's1', name: 'New'}, {id: 's2', name: 'Checked'}, {id: 's3', name: 'Done'}]);

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

function show(type: CardType | null) {
    const onSaved = jest.fn();
    const onClose = jest.fn();
    const view = render(
        <CardTypeForm
            teamId='t1'
            cardType={type}
            onSaved={onSaved}
            onClose={onClose}
        />,
    );
    return {...view, onSaved, onClose};
}

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const input = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string, value: string) => fireEvent.change(input(name), {target: {value}});
const click = (name: string) => fireEvent.click(button(name));
const save = async (name = 'Save') => {
    click(name);
    await act(async () => {});
};
const values = (name: RegExp) => screen.queryAllByLabelText(name).map((el) => (el as HTMLInputElement).value);
const fieldLabels = () => values(/^Field \d+ label$/);
const stageNames = () => values(/^Stage \d+ name$/);
const buttonNames = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent!.trim());
const focused = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent;
const alertText = () => screen.queryByRole('alert')?.textContent;

beforeEach(() => {
    jest.resetAllMocks();
    mocked.createCardType.mockResolvedValue(saved());
    mocked.putCardType.mockResolvedValue(saved());
});

describe('the request', () => {
    test('saving without a change sends every field, hidden ones too, with all ids and the version', async () => {
        const {onSaved} = show(saved());
        await save();
        expect(mocked.putCardType.mock.calls).toEqual([['ct1', {
            version: 7,
            name: 'Laptops',
            fields: [
                {id: 'f1', label: 'Owner', kind: 'person', hidden: false},
                {id: 'f2', label: 'Colour', kind: 'choice', hidden: true, options: [{id: 'o1', label: 'Red'}, {id: 'o2', label: 'Blue'}]},
                {id: 'f3', label: 'Price', kind: 'number', hidden: false},
            ],
            stages: [{id: 's1', name: 'New'}, {id: 's2', name: 'Checked'}, {id: 's3', name: 'Done'}],
        }]]);
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(mocked.createCardType).not.toHaveBeenCalled();
    });

    test('new and renamed rows between saved ones: only saved rows carry an id, in the shown order', async () => {
        show(saved());
        type('Name', 'Notebooks');
        type('Field 1 label', 'Holder');
        click('Add field');
        type('Field 4 label', 'Site');
        type('Field 4 kind', 'link');
        click('Move Site up');
        type('Field 2 option 1', 'Crimson');
        click('Remove option Blue from Colour');
        click('Add option to Colour');
        type('Field 2 option 2', 'Green');
        click('Add stage');
        type('Stage 4 name', 'Gone');
        click('Move stage New down');
        click('Remove stage Done');
        await save();
        expect(mocked.putCardType.mock.calls).toEqual([['ct1', {
            version: 7,
            name: 'Notebooks',
            fields: [
                {id: 'f1', label: 'Holder', kind: 'person', hidden: false},
                {id: 'f2', label: 'Colour', kind: 'choice', hidden: true, options: [{id: 'o1', label: 'Crimson'}, {label: 'Green'}]},
                {label: 'Site', kind: 'link', hidden: false},
                {id: 'f3', label: 'Price', kind: 'number', hidden: false},
            ],
            stages: [{id: 's2', name: 'Checked'}, {id: 's1', name: 'New'}, {name: 'Gone'}],
        }]]);
    });

    test('a name alone is a type: no fields and no stages', async () => {
        show(null);
        type('Name', 'Permits');
        await save('Create');
        expect(mocked.createCardType.mock.calls).toEqual([['t1', {name: 'Permits', fields: [], stages: []}]]);
        expect(mocked.putCardType).not.toHaveBeenCalled();
    });

    test('options typed before the kind was changed away from choice are not sent', async () => {
        show(null);
        type('Name', 'Permits');
        click('Add field');
        type('Field 1 label', 'State');
        type('Field 1 kind', 'choice');
        click('Add option to State');
        type('Field 1 kind', 'number');
        expect(screen.queryByLabelText('Field 1 option 1')).toBeNull();
        await save('Create');
        expect(mocked.createCardType.mock.calls[0][1].fields).toEqual([{label: 'State', kind: 'number', hidden: false}]);
    });

    test('version 0 is sent, not dropped', async () => {
        show(cardType([], [], {version: 0}));
        await save();
        expect(mocked.putCardType).toHaveBeenCalledWith('ct1', {version: 0, name: 'Laptops', fields: [], stages: []});
    });

    test('the form does not change the card type it was given', async () => {
        const original = saved();
        show(original);
        type('Field 1 label', 'X');
        type('Field 2 option 1', 'Y');
        type('Stage 1 name', 'Z');
        click('Move X down');
        await save();
        expect(original).toEqual(saved());
    });
});

describe('kinds', () => {
    test('a new field starts as text and offers the seven kinds; every kind is sent', async () => {
        show(null);
        type('Name', 'All');
        const kinds: CardFieldKind[] = ['text', 'number', 'date', 'choice', 'yesno', 'person', 'link'];
        kinds.forEach((kind, i) => {
            click('Add field');
            const select = screen.getByLabelText(`Field ${i + 1} kind`) as HTMLSelectElement;
            expect(select.value).toBe('text');
            expect(Array.from(select.options).map((o) => o.value)).toEqual(kinds);
            type(`Field ${i + 1} label`, `L ${kind}`);
            type(`Field ${i + 1} kind`, kind);
        });
        click('Add option to L choice');
        type('Field 4 option 1', 'One');
        await save('Create');
        expect(mocked.createCardType.mock.calls[0][1].fields.map((f) => f.kind)).toEqual(kinds);
    });

    test('a saved field shows its kind as text, also when hidden; only a new row has the select', () => {
        show(saved());
        click('Add field');
        expect(screen.getAllByRole('combobox').map((s) => s.getAttribute('aria-label'))).toEqual(['Field 4 kind']);
        const row = (n: number) => input(`Field ${n} label`).parentElement!;
        expect(within(row(1)).getByText('Person')).toBeTruthy();
        expect(within(row(2)).getByText('Choice')).toBeTruthy();
        expect(within(row(3)).getByText('Number')).toBeTruthy();
    });
});

describe('limits: the maximum can be reached and one more is refused', () => {
    const visibleFields = (n: number) => many(n, (i) => field(`v${i}`, `V${i}`));
    const hiddenFields = (n: number) => many(n, (i) => field(`h${i}`, `H${i}`, {hidden: true}));

    test('20 visible fields', () => {
        show(cardType([...visibleFields(19), ...hiddenFields(1)]));
        expect(button('Add field').disabled).toBe(false);
        expect(button('Show H0').disabled).toBe(false);
        click('Add field');
        expect(fieldLabels()).toHaveLength(21);
        expect(button('Add field').disabled).toBe(true);
        expect(button('Show H0').disabled).toBe(true);
        click('Hide V0');
        expect(button('Add field').disabled).toBe(false);
        expect(button('Show V0').disabled).toBe(false);
        click('Show H0');
        expect(button('Hide H0').disabled).toBe(false);
        expect(button('Show V0').disabled).toBe(true);
    });

    test('40 fields in total, hidden ones included', () => {
        show(cardType([...visibleFields(5), ...hiddenFields(34)]));
        expect(button('Add field').disabled).toBe(false);
        click('Add field');
        expect(fieldLabels()).toHaveLength(40);
        expect(button('Add field').disabled).toBe(true);
        expect(button('Show H0').disabled).toBe(false);
        click('Remove field 40');
        expect(button('Add field').disabled).toBe(false);
    });

    test('30 options, counted for each field', () => {
        show(cardType([
            field('a', 'A', {kind: 'choice', options: many(29, (i) => ({id: `o${i}`, label: `O${i}`}))}),
            field('b', 'B', {kind: 'choice', options: [{id: 'x', label: 'X'}]}),
        ]));
        expect(button('Add option to A').disabled).toBe(false);
        click('Add option to A');
        expect(button('Add option to A').disabled).toBe(true);
        expect(button('Add option to B').disabled).toBe(false);
        click('Remove option O0 from A');
        expect(button('Add option to A').disabled).toBe(false);
    });

    test('20 stages', () => {
        show(cardType([], many(19, (i) => ({id: `s${i}`, name: `S${i}`}))));
        expect(button('Add stage').disabled).toBe(false);
        click('Add stage');
        expect(button('Add stage').disabled).toBe(true);
        click('Remove stage S3');
        expect(button('Add stage').disabled).toBe(false);
    });

    test('every name takes at most 64 characters', () => {
        show(saved());
        expect(screen.getAllByRole('textbox').map((el) => (el as HTMLInputElement).maxLength)).toEqual(many(9, () => 64));
    });
});

describe('rows', () => {
    test('hide and show only change that field; a hidden saved field says so and keeps its place and options', () => {
        show(saved());
        expect(screen.getAllByText('Hidden')).toHaveLength(1);
        click('Hide Owner');
        expect(screen.getAllByText('Hidden')).toHaveLength(2);
        expect(fieldLabels()).toEqual(['Owner', 'Colour', 'Price']);
        click('Show Colour');
        expect(screen.getAllByText('Hidden')).toHaveLength(1);
        expect(button('Show Owner')).toBeTruthy();
        expect(values(/^Field 2 option/)).toEqual(['Red', 'Blue']);
    });

    test('a saved field has no remove button, a new one has no hide button', () => {
        show(saved());
        click('Add field');
        type('Field 4 label', 'Site');
        const names = buttonNames();
        expect(names.filter((n) => (/^(Remove (?!stage|option)|Hide|Show)/).test(n))).toEqual(['Hide Owner', 'Show Colour', 'Hide Price', 'Remove Site']);
        click('Remove Site');
        expect(fieldLabels()).toEqual(['Owner', 'Colour', 'Price']);
    });

    test('removing the middle one of three new fields keeps the text of the others', () => {
        show(null);
        ['A', 'B', 'C'].forEach((label, i) => {
            click('Add field');
            type(`Field ${i + 1} label`, label);
        });
        click('Remove B');
        expect(fieldLabels()).toEqual(['A', 'C']);
    });

    test('fields and stages move one place, and cannot move past either end', () => {
        show(saved());
        expect(button('Move Owner up').disabled).toBe(true);
        expect(button('Move Price down').disabled).toBe(true);
        expect(button('Move stage New up').disabled).toBe(true);
        expect(button('Move stage Done down').disabled).toBe(true);
        click('Move Price up');
        expect(fieldLabels()).toEqual(['Owner', 'Price', 'Colour']);
        expect(values(/^Field 3 option/)).toEqual(['Red', 'Blue']);
        click('Move stage New down');
        click('Move stage New down');
        expect(stageNames()).toEqual(['Checked', 'Done', 'New']);
        expect(button('Move stage New down').disabled).toBe(true);
        expect(button('Move stage Checked up').disabled).toBe(true);
    });

    test('a single row cannot move, and options have no arrows', () => {
        show(cardType([field('a', 'A', {kind: 'choice', options: [{id: 'x', label: 'X'}, {id: 'y', label: 'Y'}]})], [{id: 's', name: 'S'}]));
        expect(screen.getAllByRole('button', {name: /^Move/}).map((b) => [b.getAttribute('aria-label'), (b as HTMLButtonElement).disabled])).toEqual([
            ['Move A up', true], ['Move A down', true], ['Move stage S up', true], ['Move stage S down', true],
        ]);
    });
});

describe('every control has its own name', () => {
    const expectUnique = () => {
        const names = [
            ...buttonNames(),
            ...screen.getAllByRole('textbox').map((el) => el.getAttribute('aria-label') ?? 'Name'),
            ...screen.queryAllByRole('combobox').map((el) => el.getAttribute('aria-label')),
        ];
        expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
        expect(names).not.toContain('');
    };

    test('with empty, equal and equal-but-for-spaces labels', () => {
        show(cardType([
            field('a', 'Same', {kind: 'choice', options: [{id: 'x', label: 'One'}, {id: 'y', label: 'One '}, {id: 'z', label: ''}, {id: 'w', label: ' '}]}),
            field('b', ' Same', {kind: 'choice', hidden: true, options: [{id: 'x', label: 'One'}]}),
        ], [{id: 's1', name: 'Same'}, {id: 's2', name: 'Same'}, {id: 's3', name: ''}]));
        click('Add field');
        click('Add field');
        click('Add stage');
        expectUnique();
    });

    test('an empty stage after a stage called "2"', () => {
        show(cardType([], [{id: 's1', name: '2'}]));
        click('Add stage');
        expectUnique();
    });
});

describe('focus', () => {
    test('starts on the name', () => {
        show(saved());
        expect(document.activeElement).toBe(input('Name'));
    });

    test('goes to each added row', () => {
        show(saved());
        click('Add field');
        expect(focused()).toBe('Field 4 label');
        click('Add option to Colour');
        expect(focused()).toBe('Field 2 option 3');
        click('Add stage');
        expect(focused()).toBe('Stage 4 name');
    });

    test('stays on the pressed arrow, and switches to the other one at an end', () => {
        const type4 = saved();
        type4.fields.push(field('f4', 'Site'));
        show(type4);
        click('Move Owner down');
        expect(focused()).toBe('Move Owner down');
        click('Move Owner down');
        click('Move Owner down');
        expect(focused()).toBe('Move Owner up');
        click('Move Owner up');
        expect(focused()).toBe('Move Owner up');
        click('Move stage Checked up');
        expect(focused()).toBe('Move stage Checked down');
    });

    test('after a removal: the row that took its place, else the one before, else the add button', () => {
        show(saved());
        click('Remove stage Checked');
        expect([focused(), input('Stage 2 name').value]).toEqual(['Stage 2 name', 'Done']);
        click('Remove stage Done');
        expect([focused(), input('Stage 1 name').value]).toEqual(['Stage 1 name', 'New']);
        click('Remove option Red from Colour');
        expect([focused(), input('Field 2 option 1').value]).toEqual(['Field 2 option 1', 'Blue']);
        click('Remove option Blue from Colour');
        expect(focused()).toBe('Add option to Colour');
        click('Add field');
        click('Remove field 4');
        expect(focused()).toBe('Field 3 label');
    });

    test('removing the only field goes to "Add field", and the only stage to "Add stage"', () => {
        const {unmount} = show(null);
        click('Add field');
        click('Remove field 1');
        expect(document.activeElement).toBe(button('Add field'));
        unmount();
        show(cardType([], [{id: 's', name: 'S'}]));
        click('Remove stage S');
        expect(document.activeElement).toBe(button('Add stage'));
    });

    test('typing does not move the focus back to an earlier target', () => {
        show(saved());
        click('Add field');
        input('Name').focus();
        type('Name', 'X');
        expect(document.activeElement).toBe(input('Name'));
    });
});

describe('checks before sending', () => {
    test.each<[string, CardType, string]>([
        ['a blank type name', cardType([], [], {name: ' \t '}), 'Enter a name for the card type.'],
        ['a blank label of a hidden field', cardType([field('a', 'A'), field('b', '  ', {hidden: true})]), 'Every field needs a label.'],
        ['a hidden choice without options', cardType([field('b', ' B ', {kind: 'choice', hidden: true})]), '"B" needs at least one option.'],
        ['a blank option', cardType([field('b', 'B', {kind: 'choice', options: [{id: 'x', label: 'X'}, {id: 'y', label: ' '}]})]), 'Every option needs a label.'],
        ['a blank stage', cardType([], [{id: 's', name: 'S'}, {id: 'r', name: '   '}]), 'Every stage needs a name.'],
    ])('%s is refused with a message', async (_name, given, message) => {
        const {onSaved} = show(given);
        await save();
        expect(alertText()).toBe(message);
        expect(mocked.putCardType).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
        expect(button('Save').disabled).toBe(false);
    });

    test('the message goes away once the input is good', async () => {
        const {onSaved} = show(null);
        await save('Create');
        expect(alertText()).toBeTruthy();
        type('Name', '  Permits  ');
        await save('Create');
        expect(alertText()).toBeUndefined();
        expect(onSaved).toHaveBeenCalledTimes(1);

        // The server trims, so the spaces may be sent or not.
        expect(mocked.createCardType.mock.calls[0][1].name.trim()).toBe('Permits');
    });
});

describe('sending', () => {
    test('two submits in the same tick send one request, and the buttons are off meanwhile', async () => {
        const answer = deferred<CardType>();
        mocked.putCardType.mockReturnValue(answer.promise);
        const {onSaved, onClose} = show(saved());
        const form = screen.getByRole('dialog');
        act(() => {
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
            form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}));
        });
        fireEvent.submit(form);
        expect(mocked.putCardType).toHaveBeenCalledTimes(1);
        expect(button('Save').disabled).toBe(true);
        expect(button('Cancel').disabled).toBe(true);
        fireEvent.keyDown(form, {key: 'Escape'});
        expect(onClose).not.toHaveBeenCalled();
        expect(onSaved).not.toHaveBeenCalled();
        const result = saved();
        await act(async () => answer.resolve(result));
        expect(onSaved.mock.calls).toEqual([[result]]);
    });

    test('a 409 shows the server message, keeps every row, and the next try sends the same input', async () => {
        mocked.putCardType.mockRejectedValueOnce(new client.ApiError('conflict: card type changed', 409));
        const {onSaved, onClose} = show(saved());
        type('Name', 'Notebooks');
        click('Hide Owner');
        click('Add field');
        type('Field 4 label', 'Site');
        type('Field 2 option 1', 'Crimson');
        click('Remove stage New');
        await save();
        expect(alertText()).toBe('conflict: card type changed');
        expect(input('Name').value).toBe('Notebooks');
        expect(fieldLabels()).toEqual(['Owner', 'Colour', 'Price', 'Site']);
        expect(button('Show Owner')).toBeTruthy();
        expect(values(/^Field 2 option/)).toEqual(['Crimson', 'Blue']);
        expect(stageNames()).toEqual(['Checked', 'Done']);
        expect([onSaved, onClose].map((f) => f.mock.calls.length)).toEqual([0, 0]);
        await save();
        expect(alertText()).toBeUndefined();
        expect(mocked.putCardType.mock.calls[1]).toEqual(mocked.putCardType.mock.calls[0]);
        expect(onSaved).toHaveBeenCalledTimes(1);
    });

    test.each([['no message', new Error('')], ['not an error', 'boom']])('a failure with %s still says something, also when creating', async (_name, err) => {
        mocked.createCardType.mockRejectedValue(err);
        show(null);
        type('Name', 'Permits');
        await save('Create');
        expect(alertText()).toBe('Something went wrong');
        expect(button('Create').disabled).toBe(false);
        expect(button('Cancel').disabled).toBe(false);
    });
});

test('Escape from inside a row and Cancel close without saving; other keys do not', () => {
    const {onClose} = show(saved());
    fireEvent.keyDown(input('Field 1 label'), {key: 'a'});
    fireEvent.keyDown(input('Field 1 label'), {key: 'Enter'});
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input('Field 1 label'), {key: 'Escape'});
    expect(onClose).toHaveBeenCalledTimes(1);
    click('Cancel');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mocked.putCardType).not.toHaveBeenCalled();
});

test('the dialog is named by its heading, and script-like labels stay text', () => {
    const {unmount, container} = show(cardType([field('f', '<img src=x onerror=alert(1)>')], [{id: 's', name: '<script>1</script>'}]));
    expect(screen.getByRole('dialog', {name: 'Edit card type'}).getAttribute('aria-modal')).toBe('true');
    expect(container.querySelector('img, script')).toBeNull();
    expect(button('Hide <img src=x onerror=alert(1)>')).toBeTruthy();
    unmount();
    show(null);
    expect(screen.getByRole('dialog', {name: 'New card type'})).toBeTruthy();
});
