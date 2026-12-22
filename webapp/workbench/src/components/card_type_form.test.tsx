// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import CardTypeForm from './card_type_form';

import * as client from '../client';
import type {CardType} from '../types';

jest.mock('../client', () => ({createCardType: jest.fn(), putCardType: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const laptops: CardType = {
    id: 'ct1',
    team_id: 't',
    name: 'Laptops',
    fields: [
        {id: 'f1', label: 'Owner', kind: 'person', options: [], hidden: false},
        {id: 'f2', label: 'Colour', kind: 'choice', options: [{id: 'o1', label: 'Red'}], hidden: true},
    ],
    stages: [{id: 's1', name: 'New'}, {id: 's2', name: 'Done'}],
    version: 3,
    created_by: 'u1',
    updated_by: 'u1',
    create_at: 1,
    update_at: 1,
};

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), {target: {value}});

function show(cardType: CardType | null) {
    const onSaved = jest.fn();
    render(
        <CardTypeForm
            teamId='t'
            cardType={cardType}
            onSaved={onSaved}
            onClose={jest.fn()}
        />,
    );
    return onSaved;
}

beforeEach(() => {
    jest.resetAllMocks();
    mocked.createCardType.mockResolvedValue(laptops);
    mocked.putCardType.mockResolvedValue(laptops);
});

test('creates a type without ids and submits only once', async () => {
    const onSaved = show(null);
    type('Name', 'Permits');
    click('Add field');
    type('Field 1 label', 'State');
    type('Field 1 kind', 'choice');
    click('Add option to State');
    type('Field 1 option 1', 'Open');
    click('Add stage');
    type('Stage 1 name', 'Filed');
    click('Create');
    click('Create');
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(laptops));
    expect(mocked.createCardType.mock.calls).toEqual([['t', {
        name: 'Permits',
        fields: [{label: 'State', kind: 'choice', hidden: false, options: [{label: 'Open'}]}],
        stages: [{name: 'Filed'}],
    }]]);
});

test('editing sends the version and every field id, with saved kinds fixed and no removal', async () => {
    const onSaved = show(laptops);
    expect(screen.queryByLabelText('Field 1 kind')).toBeNull();
    expect(screen.queryByRole('button', {name: 'Remove Owner'})).toBeNull();
    expect(screen.getByText('People named in Person fields get an inbox notice when a card enters a stage.')).toBeTruthy();
    click('Hide Owner');
    click('Show Colour');
    click('Move Colour up');
    click('Remove stage New');
    click('Save');
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(mocked.putCardType.mock.calls).toEqual([['ct1', {
        version: 3,
        name: 'Laptops',
        fields: [
            {id: 'f2', label: 'Colour', kind: 'choice', hidden: false, options: [{id: 'o1', label: 'Red'}]},
            {id: 'f1', label: 'Owner', kind: 'person', hidden: true},
        ],
        stages: [{id: 's2', name: 'Done'}],
    }]]);
});

test('blocks an empty name and a choice without options', () => {
    show(null);
    click('Create');
    expect(screen.getByRole('alert').textContent).toBe('Enter a name for the card type.');
    type('Name', 'Permits');
    click('Add field');
    type('Field 1 label', 'State');
    type('Field 1 kind', 'choice');
    click('Create');
    expect(screen.getByRole('alert').textContent).toBe('"State" needs at least one option.');
    expect(mocked.createCardType).not.toHaveBeenCalled();
});

test('a server refusal is shown and the input is kept', async () => {
    mocked.putCardType.mockRejectedValue(new Error('the card type was changed by someone else'));
    const onSaved = show(laptops);
    type('Name', 'Notebooks');
    click('Save');
    expect((await screen.findByRole('alert')).textContent).toBe('the card type was changed by someone else');
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Notebooks');
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByRole('button', {name: 'Save'}) as HTMLButtonElement).disabled).toBe(false);
});

test('keeps focus on a sensible control after moving and removing rows', () => {
    show(laptops);
    click('Move Owner down');
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Move Owner up'}));
    click('Remove stage New');
    expect(document.activeElement).toBe(screen.getByLabelText('Stage 1 name'));
    click('Remove stage Done');
    expect(document.activeElement).toBe(screen.getByRole('button', {name: 'Add stage'}));
});

test('a typed name never equals the fallback of an empty row', () => {
    show(null);
    click('Add field');
    type('Field 1 label', 'field 2');
    click('Add field');
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
    expect(new Set(names).size).toBe(names.length);
});
