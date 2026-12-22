// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import CardsMain from './cards_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import type {Card, CardType} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listCardTypes: jest.fn(),
    listCards: jest.fn(),
    getCard: jest.fn(),
    createCard: jest.fn(),
    patchCard: jest.fn(),
    deleteCard: jest.fn(),
    deleteCardType: jest.fn(),
}));
jest.mock('../people_store', () => {
    const people = {users: []};
    return {usePeople: () => people, loadPeople: () => Promise.resolve(), displayName: (u: {username: string}) => u.username};
});
const mocked = client as jest.Mocked<typeof client>;

const type = (id: string, name: string, stages: CardType['stages'] = []): CardType => ({id, team_id: 't', name, fields: [{id: `${id}-note`, label: 'Note', kind: 'text', options: [], hidden: false}], stages, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});
const leases = type('ct1', 'Leases', [{id: 's1', name: 'New'}, {id: 's2', name: 'Done'}]);
const laptops = type('ct2', 'Laptops');
const card = (id: string, extra: Partial<Card> = {}): Card => ({id, type_id: 'ct1', team_id: 't', title: `Card ${id}`, stage_id: 's1', values: {}, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...extra});
const other = card('c2', {type_id: 'ct2', stage_id: ''});

const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}}};

beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    window.history.replaceState({}, '', '/loft/cards');
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listCardTypes.mockResolvedValue([leases, laptops]);
    mocked.listCards.mockImplementation(async (id) => (id === 'ct1' ? [card('c1')] : [other]));
    mocked.getCard.mockImplementation(async (id) => (id === 'c2' ? other : card(id)));
});
afterEach(() => setHostStore(null));

const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const typeSelect = () => screen.getByLabelText('Card type') as HTMLSelectElement;
const go = (url: string) => act(async () => {
    window.history.pushState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
});

test('a linked card selects its type and opens; a second link opens the second card', async () => {
    window.history.replaceState({}, '', '/loft/cards?card=c2');
    render(<CardsMain/>);
    expect(await screen.findByRole('dialog', {name: 'Edit card'})).toBeTruthy();
    expect(typeSelect().value).toBe('ct2');
    expect(screen.queryByRole('button', {name: 'Board'})).toBeNull();

    await go('/loft/cards?card=c1');
    await waitFor(() => expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Card c1'));
    expect(typeSelect().value).toBe('ct1');

    click('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.search).toBe('');
});

test.each([
    ['a deleted card', () => Promise.reject(new client.ApiError('card not found', 404)), 'This card no longer exists.'],
    ['a team the user is not in', () => Promise.reject(new client.ApiError('forbidden', 403)), 'You cannot open this card.'],
    ['another team of the user', () => Promise.resolve(card('c9', {team_id: 'u'})), 'This card belongs to another team.'],
])('link to %s', async (_, reply, message) => {
    mocked.getCard.mockImplementation(reply);
    window.history.replaceState({}, '', '/loft/cards?card=c9');
    render(<CardsMain/>);
    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(await screen.findByRole('button', {name: 'Card c1'})).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
});

test('a late list for a previous type is ignored', async () => {
    let late!: (cards: Card[]) => void;
    mocked.listCards.mockImplementationOnce(() => new Promise((resolve) => {
        late = resolve;
    }));
    render(<CardsMain/>);
    await screen.findByLabelText('Card type');
    change('Card type', 'ct2');
    await screen.findByRole('button', {name: 'Card c2'});
    await act(async () => late([card('c1')]));
    expect(screen.queryByRole('button', {name: 'Card c1'})).toBeNull();
});

test('an edit sends only what changed, or nothing; a failed refetch keeps the data', async () => {
    mocked.patchCard.mockResolvedValue(card('c1', {title: 'Renamed'}));
    render(<CardsMain/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Card c1'}));
    await screen.findByRole('dialog');
    await act(async () => click('Save'));
    expect(mocked.patchCard).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    click('Card c1');
    await screen.findByRole('dialog');
    change('Note', 'hello');
    mocked.listCards.mockRejectedValue(new Error('offline'));
    await act(async () => click('Save'));
    expect(mocked.patchCard.mock.calls).toEqual([['c1', {values: {'ct1-note': 'hello'}}]]);
    expect((await screen.findByRole('alert')).textContent).toBe('offline');
    expect(screen.getByRole('button', {name: 'Renamed'})).toBeTruthy();
});

test('a move is shown at once, a second one waits, and a failure puts the card back', async () => {
    let fail!: (err: Error) => void;
    mocked.patchCard.mockImplementation(() => new Promise((_, reject) => {
        fail = reject;
    }));
    render(<CardsMain/>);
    await screen.findByRole('button', {name: 'Card c1'});
    click('Board');
    const column = (name: string) => screen.getByRole('region', {name});
    const drag = (to: string) => {
        fireEvent.dragStart(screen.getByRole('button', {name: 'Card c1'}));
        fireEvent.drop(column(to));
    };
    drag('Done');
    expect(column('Done').textContent).toBe('Done1Card c1');
    drag('New');
    expect(mocked.patchCard.mock.calls).toEqual([['c1', {stage_id: 's2'}]]);
    await act(async () => fail(new Error('not allowed')));
    expect(column('New').textContent).toBe('New1Card c1');
    expect(screen.getByRole('alert').textContent).toBe('not allowed');
});

test('deleting a card or a type asks first and happens once', async () => {
    mocked.deleteCard.mockResolvedValue();
    mocked.deleteCardType.mockRejectedValue(new Error('the card type still has cards'));
    render(<CardsMain/>);
    fireEvent.click(await screen.findByRole('button', {name: 'Card c1'}));
    await screen.findByRole('dialog');
    click('Delete card');
    expect(mocked.deleteCard).not.toHaveBeenCalled();
    await act(async () => {
        click('Confirm delete');
        click('Confirm delete');
    });
    expect(mocked.deleteCard.mock.calls).toEqual([['c1']]);
    expect(screen.queryByRole('dialog')).toBeNull();

    click('Delete type');
    expect(mocked.deleteCardType).not.toHaveBeenCalled();
    await act(async () => click('Confirm delete'));
    expect(mocked.deleteCardType.mock.calls).toEqual([['ct1']]);
    expect(screen.getByRole('alert').textContent).toBe('the card type still has cards');
});

test('closing the type form reloads the types; with none the empty state shows', async () => {
    mocked.listCardTypes.mockResolvedValue([]);
    render(<CardsMain/>);
    expect(await screen.findByText('No card types yet. Create the first one.')).toBeTruthy();
    click('New type');
    mocked.listCardTypes.mockResolvedValue([laptops]);
    await act(async () => click('Cancel'));
    expect(typeSelect().value).toBe('ct2');
});

test('a refused delete keeps the shown type and its message when an earlier type arrives', async () => {
    mocked.deleteCardType.mockRejectedValue(new Error('the card type still has cards'));
    render(<CardsMain/>);
    await screen.findByRole('button', {name: 'Card c1'});
    click('Delete type');
    mocked.listCardTypes.mockResolvedValue([type('ct0', 'Assets'), leases, laptops]);
    await act(async () => click('Confirm delete'));
    expect(screen.getByRole('option', {name: 'Assets'})).toBeTruthy();
    expect(typeSelect().value).toBe('ct1');
    expect(screen.getByRole('alert').textContent).toBe('the card type still has cards');
});
