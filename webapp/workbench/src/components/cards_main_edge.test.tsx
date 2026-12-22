// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import CardsMain from './cards_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import type {Card, CardField, CardType, TeamUser} from '../types';

jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listCardTypes: jest.fn(),
    createCardType: jest.fn(),
    putCardType: jest.fn(),
    deleteCardType: jest.fn(),
    listCards: jest.fn(),
    getCard: jest.fn(),
    createCard: jest.fn(),
    patchCard: jest.fn(),
    deleteCard: jest.fn(),
}));
const mockPeople: {users: TeamUser[]} = {users: []};
jest.mock('../people_store', () => ({
    usePeople: () => mockPeople,
    loadPeople: () => Promise.resolve(),
    displayName: (u: {username: string}) => u.username,
}));
const mocked = client as jest.Mocked<typeof client>;
const {ApiError} = client;

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const field = (id: string, label: string, kind: CardField['kind'], over: Partial<CardField> = {}): CardField => ({id, label, kind, options: [], hidden: false, ...over});
const type = (id: string, name: string, over: Partial<CardType> = {}): CardType => ({id, team_id: 't', name, fields: [], stages: [], version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});
const STAGES = [{id: 's1', name: 'New'}, {id: 's2', name: 'Checked'}, {id: 's3', name: 'Done'}];
const leases = type('ct1', 'Leases', {
    stages: STAGES,
    fields: [
        field('note', 'Note', 'text'),
        field('owner', 'Owner', 'person'),
        field('secret', 'Secret', 'text', {hidden: true}),
    ],
});
const tickets = type('ct2', 'Tickets');
const visitors = type('cu1', 'Visitors', {team_id: 'u'});
const card = (id: string, over: Partial<Card> = {}): Card => ({id, type_id: 'ct1', team_id: 't', title: `Card ${id}`, stage_id: 's1', values: {}, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1, ...over});

// What the fake server holds; a test changes it before the action under test.
let types: Record<string, CardType[]>;
let cards: Record<string, Card[]>;

const TEAMS = {t: {name: 'loft'}, u: {name: 'other'}};
let teamId = 't';
const listeners = new Set<() => void>();
const switchTeam = (id: string) => act(async () => {
    teamId = id;
    listeners.forEach((l) => l());
});

const setUrl = (url: string) => window.history.replaceState({}, '', url);
const popstate = () => window.dispatchEvent(new PopStateEvent('popstate'));
const go = (url: string) => act(async () => {
    window.history.pushState({}, '', url);
    popstate();
});
const mount = (search = '') => {
    setUrl(`/loft/cards${search}`);
    return act(async () => {
        render(<CardsMain/>);
    });
};

const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const has = (name: string) => screen.queryByRole('button', {name}) !== null;
const click = (name: string) => act(async () => {
    fireEvent.click(button(name));
});
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), {target: {value}});
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const pick = (id: string) => act(async () => change('Card type', id));
const shownType = () => (screen.getByLabelText('Card type') as HTMLSelectElement).value;
const typeNames = () => Array.from((screen.getByLabelText('Card type') as HTMLSelectElement).options).map((o) => o.textContent);
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
const dialog = () => screen.queryByRole('dialog');
const openTitle = () => (dialog() ? input('Title').value : null);
const loading = () => screen.queryByText('Loading…') !== null;
const column = (name: string) => screen.getByRole('region', {name}).textContent;
const drag = (title: string, to: string) => {
    fireEvent.dragStart(button(title));
    fireEvent.drop(screen.getByRole('region', {name: to}));
    return act(async () => {});
};

const EMPTY = 'No card types yet. Create the first one.';
const GONE = 'This card no longer exists.';
const FORBIDDEN = 'You cannot open this card.';
const OTHER_TEAM = 'This card belongs to another team.';

beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
    mockPeople.users = [];
    teamId = 't';
    listeners.clear();
    types = {t: [leases, tickets], u: [visitors]};
    cards = {
        ct1: [card('c1'), card('c2')],
        ct2: [card('k1', {type_id: 'ct2', stage_id: ''})],
        cu1: [card('v1', {type_id: 'cu1', team_id: 'u', stage_id: ''})],
    };
    mocked.listCardTypes.mockImplementation(async (id) => types[id]);
    mocked.listCards.mockImplementation(async (id) => cards[id] ?? []);
    mocked.getCard.mockImplementation(async (id) => {
        const found = Object.values(cards).flat().find((c) => c.id === id);
        if (!found) {
            throw new ApiError('card not found', 404);
        }
        return found;
    });
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: teamId, teams: TEAMS}}}),
        subscribe: (l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        },
    });
});
afterEach(() => {
    cleanup();
    setHostStore(null);
    delete (window as unknown as {WebappUtils?: unknown}).WebappUtils;
    setUrl('/');
    jest.restoreAllMocks();
});

describe('loading, empty and error states', () => {
    test('types: loading first, then the empty state, never both', async () => {
        const reply = deferred<CardType[]>();
        mocked.listCardTypes.mockReturnValueOnce(reply.promise);
        await mount();
        expect(loading()).toBe(true);
        expect(screen.queryByText(EMPTY)).toBeNull();

        await act(async () => reply.resolve([]));
        expect(loading()).toBe(false);
        expect(screen.getByText(EMPTY)).toBeTruthy();
        expect(has('New type')).toBe(true);
        expect(has('New card')).toBe(false);
        expect(mocked.listCards).not.toHaveBeenCalled();
    });

    test('types: a failed first load shows the message, not the empty state and not the loader', async () => {
        mocked.listCardTypes.mockRejectedValue(new Error('store is down'));
        await mount();
        expect(alerts()).toEqual(['store is down']);
        expect(screen.queryByText(EMPTY)).toBeNull();
        expect(loading()).toBe(false);
    });

    test('types: an error without text still says something', async () => {
        mocked.listCardTypes.mockRejectedValue(new Error(''));
        await mount();
        expect(alerts()).toEqual(['Something went wrong']);
    });

    test('types: a failed refetch keeps the types and cards; the next good one clears the message', async () => {
        await mount();
        mocked.listCardTypes.mockRejectedValueOnce(new Error('offline'));
        await click('Edit type');
        await click('Cancel');
        expect(alerts()).toEqual(['offline']);
        expect(typeNames()).toEqual(['Leases', 'Tickets']);
        expect(has('Card c1')).toBe(true);

        await click('Edit type');
        await click('Cancel');
        expect(alerts()).toEqual([]);
    });

    test('cards: loading, then an empty type says so', async () => {
        const reply = deferred<Card[]>();
        mocked.listCards.mockReturnValueOnce(reply.promise);
        await mount();
        expect(loading()).toBe(true);
        expect(screen.queryByText('No cards yet.')).toBeNull();
        await act(async () => reply.resolve([]));
        expect(loading()).toBe(false);
        expect(screen.getByText('No cards yet.')).toBeTruthy();
    });

    test('cards: a failed load belongs to its type only and is retried when the type is chosen again', async () => {
        mocked.listCards.mockRejectedValueOnce(new Error('cards are down'));
        await mount();
        expect(alerts()).toEqual(['cards are down']);
        expect(loading()).toBe(false);
        expect(screen.queryByText('No cards yet.')).toBeNull();

        const reply = deferred<Card[]>();
        mocked.listCards.mockReturnValueOnce(reply.promise);
        await pick('ct2');
        expect(alerts()).toEqual([]);
        expect(loading()).toBe(true);
        await act(async () => reply.resolve(cards.ct2));
        expect(has('Card k1')).toBe(true);

        await pick('ct1');
        expect(alerts()).toEqual([]);
        expect(has('Card c1')).toBe(true);
    });

    test('nothing is requested while no team is known; a link then waits for the team and opens', async () => {
        teamId = '';
        await mount('?card=c1');
        expect(mocked.listCardTypes).not.toHaveBeenCalled();
        expect(mocked.getCard).not.toHaveBeenCalled();
        expect(alerts()).toEqual([]);

        await switchTeam('t');
        expect(openTitle()).toBe('Card c1');
        expect(window.location.search).toBe('?card=c1');
    });
});

describe('replies that arrive after something newer', () => {
    test('type switch: the older list, or its late failure, changes nothing', async () => {
        const older = deferred<Card[]>();
        const newer = deferred<Card[]>();
        mocked.listCards.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
        await mount();
        await pick('ct2');
        await act(async () => newer.resolve(cards.ct2));
        await act(async () => older.reject(new Error('late failure')));
        expect(has('Card k1')).toBe(true);
        expect(alerts()).toEqual([]);
        await pick('ct1');
        expect(alerts()).toEqual([]);
    });

    test('type switch there and back: the first list of the same type does not replace the newer one', async () => {
        const first = deferred<Card[]>();
        mocked.listCards.mockReturnValueOnce(first.promise);
        await mount();
        await pick('ct2');
        await pick('ct1');
        expect(has('Card c2')).toBe(true);
        await act(async () => first.resolve([card('old')]));
        expect(has('Card old')).toBe(false);
        expect(has('Card c2')).toBe(true);
    });

    test('team switch: the old team\'s types, arriving last, are not shown', async () => {
        const older = deferred<CardType[]>();
        mocked.listCardTypes.mockReturnValueOnce(older.promise);
        await mount();
        await switchTeam('u');
        expect(typeNames()).toEqual(['Visitors']);
        await act(async () => older.resolve([leases]));
        expect(typeNames()).toEqual(['Visitors']);
        expect(has('Card v1')).toBe(true);
    });

    test('team switch: the old team\'s late failure is not shown, and the old types vanish at once', async () => {
        await mount();
        const older = deferred<CardType[]>();
        mocked.listCardTypes.mockReturnValueOnce(older.promise);
        await click('Edit type');
        await click('Cancel');
        const newer = deferred<CardType[]>();
        mocked.listCardTypes.mockReturnValueOnce(newer.promise);
        await switchTeam('u');
        expect(screen.queryByLabelText('Card type')).toBeNull();
        expect(has('Card c1')).toBe(false);
        expect(loading()).toBe(true);
        await act(async () => older.reject(new Error('late failure')));
        expect(alerts()).toEqual([]);
        await act(async () => newer.resolve([visitors]));
        expect(shownType()).toBe('cu1');
    });

    test('link change: the first card, arriving last, neither opens nor changes the type', async () => {
        const older = deferred<Card>();
        mocked.getCard.mockReturnValueOnce(older.promise);
        await mount('?card=k1');
        await go('/loft/cards?card=c1');
        expect(openTitle()).toBe('Card c1');
        await act(async () => older.resolve(cards.ct2[0]));
        expect(openTitle()).toBe('Card c1');
        expect(shownType()).toBe('ct1');
    });

    test('link change: a late failure of the first link does not show over the second card', async () => {
        const older = deferred<Card>();
        mocked.getCard.mockReturnValueOnce(older.promise);
        await mount('?card=gone');
        await go('/loft/cards?card=c1');
        await act(async () => older.reject(new ApiError('x', 404)));
        expect(alerts()).toEqual([]);
        expect(openTitle()).toBe('Card c1');
    });

    test('two links that both fail: the message of the second stays when the first fails last', async () => {
        const older = deferred<Card>();
        mocked.getCard.mockReturnValueOnce(older.promise);
        await mount('?card=slow');
        await go('/loft/cards?card=gone');
        expect(alerts()).toEqual([GONE]);
        await act(async () => older.reject(new ApiError('x', 403)));
        expect(alerts()).toEqual([GONE]);
    });

    test('same team and type, two loads: the late failure of the older ones is not shown', async () => {
        await mount();
        const [olderTypes, olderCards] = [deferred<CardType[]>(), deferred<Card[]>()];
        mocked.listCardTypes.mockReturnValueOnce(olderTypes.promise);
        mocked.listCards.mockReturnValueOnce(olderCards.promise);
        for (let i = 0; i < 2; i++) {
            await click('Edit type'); // eslint-disable-line no-await-in-loop
            await click('Cancel'); // eslint-disable-line no-await-in-loop
        }
        await act(async () => {
            olderTypes.reject(new Error('late types'));
            olderCards.reject(new Error('late cards'));
        });
        expect(alerts()).toEqual([]);
        expect(has('Card c1')).toBe(true);
    });

    test('a card that arrives after its link was left stays closed', async () => {
        const reply = deferred<Card>();
        mocked.getCard.mockReturnValueOnce(reply.promise);
        await mount('?card=k1');
        await go('/loft/cards');
        await act(async () => reply.resolve(cards.ct2[0]));
        expect(dialog()).toBeNull();
        expect(shownType()).toBe('ct1');
    });

    test('team switch while the linked card loads: it does not open in the new team', async () => {
        const reply = deferred<Card>();
        mocked.getCard.mockReturnValueOnce(reply.promise);
        await mount('?card=c1');
        await switchTeam('u');
        await act(async () => reply.resolve(card('c1')));
        expect(dialog()).toBeNull();
        expect(alerts()).toEqual([]);
        expect(shownType()).toBe('cu1');
    });

    test('unmount: replies to every open request are dropped without errors or address changes', async () => {
        const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
        const [t, l, g] = [deferred<CardType[]>(), deferred<Card[]>(), deferred<Card>()];
        mocked.listCards.mockReturnValueOnce(l.promise);
        mocked.getCard.mockReturnValueOnce(g.promise);
        await mount('?card=c1');
        await click('Edit type');
        mocked.listCardTypes.mockReturnValueOnce(t.promise);
        await click('Cancel');
        cleanup();
        const lists = mocked.listCards.mock.calls.length;
        await act(async () => {
            t.resolve([]);
            l.reject(new Error('late'));
            g.resolve(card('c1', {type_id: 'unknown'}));
        });
        expect(window.location.search).toBe('?card=c1');
        expect(mocked.listCards).toHaveBeenCalledTimes(lists);
        expect(mocked.listCardTypes).toHaveBeenCalledTimes(2);
        expect(errors).not.toHaveBeenCalled();
    });
});

describe('links', () => {
    test('a card that exists: its type is selected, it opens, and closing removes only ?card=', async () => {
        await mount('?x=1&card=k1&y=a%20b#part');
        expect(shownType()).toBe('ct2');
        expect(openTitle()).toBe('Card k1');
        await click('Cancel');
        expect(dialog()).toBeNull();
        expect(new URLSearchParams(window.location.search).get('x')).toBe('1');
        expect(new URLSearchParams(window.location.search).get('y')).toBe('a b');
        expect(new URLSearchParams(window.location.search).has('card')).toBe(false);
        expect(window.location.hash).toBe('#part');
        expect(shownType()).toBe('ct2');
    });

    test.each([
        ['deleted card, or a deleted type', new ApiError('card not found', 404), GONE],
        ['a team the user is not in', new ApiError('forbidden', 403), FORBIDDEN],
        ['a server failure keeps its own text', new ApiError('database is down', 500), 'database is down'],
        ['a bad id keeps the server text', new ApiError('invalid card id', 400), 'invalid card id'],
        ['a plain error whose text says 404 is not a missing card', new Error('404'), '404'],
        ['a value that is not an error', 'boom', 'Something went wrong'],
    ])('%s: the message shows above the normal screen, ?card= stays', async (_, error, message) => {
        mocked.getCard.mockRejectedValue(error);
        await mount('?card=zz');
        expect(alerts()).toEqual([message]);
        const alert = screen.getByRole('alert');
        expect(alert.compareDocumentPosition(button('Card c1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(dialog()).toBeNull();
        expect(window.location.search).toBe('?card=zz');
    });

    test('a card of another team: its message, no dialog, and no type or team change', async () => {
        await mount('?card=v1');
        expect(alerts()).toEqual([OTHER_TEAM]);
        expect(dialog()).toBeNull();
        expect(shownType()).toBe('ct1');
        expect(typeNames()).toEqual(['Leases', 'Tickets']);
        expect(mocked.listCardTypes).toHaveBeenCalledTimes(1);
        expect(window.location.search).toBe('?card=v1');
    });

    test('a failed link also shows when the team has no types', async () => {
        types.t = [];
        await mount('?card=zz');
        expect(alerts()).toEqual([GONE]);
        expect(screen.getByText(EMPTY)).toBeTruthy();
    });

    test('the message survives a type switch and a refetch, and goes once another card opens', async () => {
        await mount('?card=zz');
        await pick('ct2');
        await click('New type');
        await click('Cancel');
        expect(alerts()).toEqual([GONE]);

        await click('Card k1');
        expect(alerts()).toEqual([]);
        expect(openTitle()).toBe('Card k1');
        expect(window.location.search).toBe('?card=k1');
        await click('Cancel');
        expect(alerts()).toEqual([]);
        expect(window.location.search).toBe('');
    });

    // A short failure leaves the message and ?card=c1 behind; the card is in the table and must still open.
    test('clicking the very card whose link failed tries it again', async () => {
        mocked.getCard.mockRejectedValueOnce(new Error('offline'));
        await mount('?card=c1');
        expect(alerts()).toEqual(['offline']);
        await click('Card c1');
        expect(openTitle()).toBe('Card c1');
        expect(alerts()).toEqual([]);
    });

    test('a type made after the list was loaded: the types reload once and the card opens', async () => {
        await mount();
        const late = type('ct9', 'Added later');
        types.t = [...types.t, late];
        cards.ct9 = [card('n1', {type_id: 'ct9', stage_id: ''})];
        await go('/loft/cards?card=n1');
        expect(mocked.listCardTypes).toHaveBeenCalledTimes(2);
        expect(shownType()).toBe('ct9');
        expect(openTitle()).toBe('Card n1');
    });

    test('a type the server never lists: one reload, no request loop', async () => {
        cards.ghost = [card('g1', {type_id: 'ghost'})];
        await mount();
        await go('/loft/cards?card=g1');
        await act(async () => {});
        expect(mocked.listCardTypes).toHaveBeenCalledTimes(2);
        expect(mocked.getCard).toHaveBeenCalledTimes(1);
        expect(dialog()).toBeNull();
        expect(shownType()).toBe('ct1');
    });

    test('a second link while a card is open replaces it, without the first card\'s typed text', async () => {
        await mount('?card=c1');
        change('Title', 'half written');
        await go('/loft/cards?card=c2');
        expect(screen.getAllByRole('dialog')).toHaveLength(1);
        expect(openTitle()).toBe('Card c2');
        await click('Save');
        expect(mocked.patchCard).not.toHaveBeenCalled();
    });

    test('a second link that fails closes the first card and shows the message', async () => {
        await mount('?card=c1');
        await go('/loft/cards?card=zz');
        expect(dialog()).toBeNull();
        expect(alerts()).toEqual([GONE]);
    });

    test('back and forward follow the address', async () => {
        await mount('?card=c1');
        await go('/loft/cards?card=k1');
        expect(openTitle()).toBe('Card k1');
        const step = async (search: string) => act(async () => {
            setUrl(`/loft/cards${search}`);
            popstate();
        });
        await step('?card=c1');
        expect(openTitle()).toBe('Card c1');
        expect(shownType()).toBe('ct1');
        await step('');
        expect(dialog()).toBeNull();
        await step('?card=k1');
        expect(openTitle()).toBe('Card k1');
        expect(shownType()).toBe('ct2');
    });

    test('a late save of the first card does not close the second', async () => {
        const saved = deferred<Card>();
        mocked.patchCard.mockReturnValueOnce(saved.promise);
        await mount('?card=c1');
        change('Title', 'Renamed');
        await click('Save');
        await go('/loft/cards?card=c2');
        await act(async () => saved.resolve(card('c1', {title: 'Renamed'})));
        expect(openTitle()).toBe('Card c2');
        expect(window.location.search).toBe('?card=c2');
    });

    test.each([
        ['?card=', null],
        ['?card', null],
        ['?card=..%2F..%2Fusers', '../../users'],
        ['?card=%E0%A4%A', new URLSearchParams('?card=%E0%A4%A').get('card')],
        ['?card=%3Cscript%3E', '<script>'],
        ['?card=__proto__', '__proto__'],
    ])('odd id %s asks for exactly that id or for nothing', async (search, id) => {
        await mount(search);
        expect(mocked.getCard.mock.calls).toEqual(id === null ? [] : [[id]]);
        expect(alerts()).toEqual(id === null ? [] : [GONE]);
        expect(has('Card c1')).toBe(true);
        expect(document.querySelector('script')).toBeNull();
    });

    test('a team switch closes the card, drops its ?card= and shows no message', async () => {
        await mount('?x=1&card=c1');
        expect(openTitle()).toBe('Card c1');
        await switchTeam('u');
        expect(dialog()).toBeNull();
        expect(window.location.search).toBe('?x=1');
        expect(alerts()).toEqual([]);
        expect(shownType()).toBe('cu1');
        expect(mocked.getCard.mock.calls).toEqual([['c1']]);
    });
});

describe('a link to a card of team u while the current team is still t', () => {
    // The host (team_controller.tsx, teamScopedProductReady) mounts a team product only while the team in the
    // address is the current team. It takes the screen off as soon as the address names another team.
    const Host = ({urlTeam}: {urlTeam: string}) => {
        const current = React.useSyncExternalStore((l) => {
            listeners.add(l);
            return () => listeners.delete(l);
        }, () => teamId);
        return current === urlTeam ? <CardsMain/> : null;
    };

    test('cold: the host waits for the team, then the card opens and ?card= stays', async () => {
        setUrl('/other/cards?card=v1');
        await act(async () => {
            render(<Host urlTeam='u'/>);
        });
        expect(mocked.getCard).not.toHaveBeenCalled();
        await switchTeam('u');
        expect(openTitle()).toBe('Card v1');
        expect(shownType()).toBe('cu1');
        expect(alerts()).toEqual([]);
        expect(window.location.search).toBe('?card=v1');
    });

    test('Cards already open in team t: the address changes first, the team later; the card opens', async () => {
        setUrl('/loft/cards?card=c1');
        const {rerender} = render(<Host urlTeam='t'/>);
        await act(async () => {});
        expect(openTitle()).toBe('Card c1');

        await act(async () => {
            window.history.pushState({}, '', '/other/cards?card=v1');
            popstate();
            rerender(<Host urlTeam='u'/>);
        });
        expect(screen.queryByRole('heading', {name: 'Cards'})).toBeNull();
        await switchTeam('u');
        expect(openTitle()).toBe('Card v1');
        expect(window.location.search).toBe('?card=v1');
        expect(alerts()).toEqual([]);
    });

    test('without that gate the screen takes the change for a team switch: the card is dropped, not opened', async () => {
        await mount('?card=v1');
        expect(alerts()).toEqual([OTHER_TEAM]);
        await switchTeam('u');
        expect(dialog()).toBeNull();
        expect(window.location.search).toBe('');
        expect(alerts()).toEqual([]);
        expect(shownType()).toBe('cu1');
    });
});

describe('editing a card', () => {
    beforeEach(() => {
        cards.ct1 = [card('c1', {values: {note: 'old note', owner: 'left', secret: 'hush'}}), card('c2')];
        mockPeople.users = [{id: 'ann', username: 'ann'} as TeamUser];
        mocked.patchCard.mockImplementation(async (id, patch) => ({...card(id), ...patch, values: {...patch.values}}));
    });

    test.each<[string, () => void, Parameters<typeof client.patchCard>[1]]>([
        ['the title', () => change('Title', 'New title'), {title: 'New title'}],
        ['the stage', () => change('Stage', 's3'), {stage_id: 's3'}],
        ['a cleared text', () => change('Note', ''), {values: {note: ''}}],
        ['a cleared person', () => change('Owner', ''), {values: {owner: ''}}],
        ['a value typed and typed back', () => {
            change('Note', 'x');
            change('Note', 'old note');
            change('Title', 'T');
        }, {title: 'T'}],
    ])('only %s is sent', async (_, edit, patch) => {
        await mount('?card=c1');
        edit();
        await click('Save');
        expect(mocked.patchCard.mock.calls).toEqual([['c1', patch]]);
        expect(dialog()).toBeNull();
        expect(window.location.search).toBe('');
    });

    test('a former member stays chosen and saving something else does not send them; hidden fields never show', async () => {
        await mount('?card=c1');
        const owner = screen.getByLabelText('Owner') as HTMLSelectElement;
        expect(owner.selectedOptions[0].textContent).toBe('Former member');
        expect(owner.value).toBe('left');
        expect(screen.queryByLabelText('Secret')).toBeNull();
        await click('Save');
        expect(mocked.patchCard).not.toHaveBeenCalled();
    });

    test('the saved card shows at once and the list is read again', async () => {
        await mount('?card=c1');
        const reads = mocked.listCards.mock.calls.length;
        change('Title', 'Renamed');
        mocked.listCards.mockReturnValueOnce(new Promise(() => {}));
        await click('Save');
        expect(has('Renamed')).toBe(true);
        expect(has('Card c2')).toBe(true);
        expect(mocked.listCards).toHaveBeenCalledTimes(reads + 1);
    });

    test('a server error stays in the form with the typed text, and a retry works', async () => {
        mocked.patchCard.mockRejectedValueOnce(new ApiError('note is too long', 400));
        await mount('?card=c1');
        change('Note', 'my long text');
        await click('Save');
        expect(alerts()).toEqual(['note is too long']);
        expect(input('Note').value).toBe('my long text');
        expect(window.location.search).toBe('?card=c1');
        await click('Save');
        expect(mocked.patchCard).toHaveBeenCalledTimes(2);
        expect(dialog()).toBeNull();
    });

    test('two submits while the first is saving send one request', async () => {
        const saved = deferred<Card>();
        mocked.patchCard.mockReturnValueOnce(saved.promise);
        await mount('?card=c1');
        change('Title', 'Once');
        await act(async () => {
            fireEvent.submit(dialog()!);
            fireEvent.submit(dialog()!);
        });
        expect(mocked.patchCard).toHaveBeenCalledTimes(1);
        await act(async () => saved.resolve(card('c1', {title: 'Once'})));
        expect(dialog()).toBeNull();
    });

    test('a blank title cannot be saved', async () => {
        await mount('?card=c1');
        change('Title', '   ');
        expect(button('Save').disabled).toBe(true);
        await act(async () => {
            fireEvent.submit(dialog()!);
        });
        expect(mocked.patchCard).not.toHaveBeenCalled();
    });

    test('reopening a card reads it again instead of showing the old copy', async () => {
        await mount('?card=c1');
        await click('Cancel');
        cards.ct1 = [card('c1', {title: 'Changed by a colleague'})];
        await click('Card c1');
        expect(openTitle()).toBe('Changed by a colleague');
    });
});

describe('new card', () => {
    test('starts in the first stage, sends only filled fields, and the list is read again', async () => {
        mocked.createCard.mockResolvedValue(card('c3'));
        await mount();
        await click('New card');
        expect(input('Stage').value).toBe('s1');
        change('Title', 'Fresh');
        change('Note', 'n');
        cards.ct1 = [card('c3', {title: 'Fresh'}), ...cards.ct1];
        await click('Create');
        expect(mocked.createCard.mock.calls).toEqual([['ct1', {title: 'Fresh', stage_id: 's1', values: {note: 'n'}}]]);
        expect(has('Fresh')).toBe(true);
        expect(window.location.search).toBe('');
    });

    test('a type without stages sends no stage and offers none', async () => {
        mocked.createCard.mockResolvedValue(card('k2', {type_id: 'ct2'}));
        await mount();
        await pick('ct2');
        await click('New card');
        expect(screen.queryByLabelText('Stage')).toBeNull();
        change('Title', 'Fresh');
        await click('Create');
        expect(mocked.createCard.mock.calls).toEqual([['ct2', {title: 'Fresh', values: {}}]]);
    });

    test('a refusal keeps the form and what was typed', async () => {
        mocked.createCard.mockRejectedValue(new ApiError('a card type holds at most 2000 cards', 409));
        await mount();
        await click('New card');
        change('Title', 'One too many');
        await click('Create');
        expect(alerts()).toEqual(['a card type holds at most 2000 cards']);
        expect(input('Title').value).toBe('One too many');
    });
});

describe('deleting', () => {
    test('card: asking and keeping it deletes nothing', async () => {
        await mount('?card=c1');
        await click('Delete card');
        expect(screen.getByText('Delete this card?')).toBeTruthy();
        await click('Keep card');
        expect(has('Confirm delete')).toBe(false);
        expect(has('Delete card')).toBe(true);
        expect(mocked.deleteCard).not.toHaveBeenCalled();
    });

    test('card: gone from the list at once and from the address, even while the list reloads', async () => {
        mocked.deleteCard.mockResolvedValue();
        await mount('?x=1&card=c1');
        await click('Delete card');
        mocked.listCards.mockReturnValueOnce(new Promise(() => {}));
        await click('Confirm delete');
        expect(dialog()).toBeNull();
        expect(has('Card c1')).toBe(false);
        expect(has('Card c2')).toBe(true);
        expect(window.location.search).toBe('?x=1');
    });

    test('card: a failure stays in the dialog and can be tried again', async () => {
        mocked.deleteCard.mockRejectedValueOnce(new ApiError('try later', 503)).mockResolvedValueOnce();
        await mount('?card=c1');
        await click('Delete card');
        await click('Confirm delete');
        expect(alerts()).toEqual(['try later']);
        expect(openTitle()).toBe('Card c1');
        await click('Confirm delete');
        expect(mocked.deleteCard).toHaveBeenCalledTimes(2);
        expect(dialog()).toBeNull();
    });

    test('card: a delete that ends after another card was opened leaves that one open', async () => {
        const done = deferred<void>();
        mocked.deleteCard.mockReturnValueOnce(done.promise);
        await mount('?card=c1');
        await click('Delete card');
        await click('Confirm delete');
        expect(button('Confirm delete').disabled).toBe(true);
        await go('/loft/cards?card=c2');
        cards.ct1 = [card('c2')];
        await act(async () => done.resolve());
        expect(openTitle()).toBe('Card c2');
        expect(has('Card c1')).toBe(false);
    });

    test('type: the question names the type; keeping it deletes nothing', async () => {
        await mount();
        await click('Delete type');
        expect(screen.getByText('Delete card type "Leases"?')).toBeTruthy();
        await click('Keep type');
        expect(has('Confirm delete')).toBe(false);
        expect(mocked.deleteCardType).not.toHaveBeenCalled();
    });

    test('type: the question for one type is not a question for another', async () => {
        await mount();
        await click('Delete type');
        await pick('ct2');
        expect(has('Confirm delete')).toBe(false);
        expect(has('Delete type')).toBe(true);
    });

    test('type: a double click sends one request; the type goes and the first remaining one shows', async () => {
        const done = deferred<void>();
        mocked.deleteCardType.mockReturnValue(done.promise);
        await mount();
        await pick('ct2');
        await click('Delete type');
        await act(async () => {
            fireEvent.click(button('Confirm delete'));
            fireEvent.click(button('Confirm delete'));
        });
        expect(mocked.deleteCardType.mock.calls).toEqual([['ct2']]);
        expect(button('Confirm delete').disabled).toBe(true);
        mocked.listCardTypes.mockRejectedValueOnce(new Error('offline'));
        await act(async () => done.resolve());
        expect(typeNames()).toEqual(['Leases']);
        expect(has('Card c1')).toBe(true);
        expect(has('Confirm delete')).toBe(false);
    });

    test('type: deleting the last one leads to the empty state', async () => {
        types.t = [tickets];
        mocked.deleteCardType.mockImplementation(async () => {
            types.t = [];
        });
        await mount();
        await click('Delete type');
        await click('Confirm delete');
        expect(screen.getByText(EMPTY)).toBeTruthy();
        expect(alerts()).toEqual([]);
    });

    test('type: a 409 keeps the type and its cards, shows the message there only, and a retry clears it', async () => {
        mocked.deleteCardType.mockRejectedValueOnce(new ApiError('the card type still has cards', 409)).mockResolvedValueOnce();
        await mount();
        await click('Delete type');
        await click('Confirm delete');
        expect(alerts()).toEqual(['the card type still has cards']);
        expect(shownType()).toBe('ct1');
        expect(has('Card c1')).toBe(true);
        expect(has('Delete type')).toBe(true);

        await pick('ct2');
        expect(alerts()).toEqual([]);
        await pick('ct1');
        types.t = [tickets];
        await click('Delete type');
        await click('Confirm delete');
        expect(alerts()).toEqual([]);
        expect(shownType()).toBe('ct2');
    });
});

describe('moving cards on the board', () => {
    let replies: Record<string, ReturnType<typeof deferred<Card>>>;
    beforeEach(() => {
        localStorage.setItem('wb.cards.view.ct1', 'board');
        replies = {c1: deferred<Card>(), c2: deferred<Card>()};
        mocked.patchCard.mockImplementation((id) => replies[id].promise);
    });

    test('shown at once, kept after the save even when the reload fails, and only the stage is sent', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        expect(column('Checked')).toBe('Checked1Card c1');
        expect(column('New')).toBe('New1Card c2');
        expect(mocked.patchCard.mock.calls).toEqual([['c1', {stage_id: 's2'}]]);
        mocked.listCards.mockRejectedValueOnce(new Error('offline'));
        await act(async () => replies.c1.resolve(card('c1', {stage_id: 's2'})));
        expect(column('Checked')).toBe('Checked1Card c1');
        expect(alerts()).toEqual(['offline']);
    });

    test('a failure puts the card back with the message; the card can then be moved again, which clears it', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        mocked.listCards.mockRejectedValueOnce(new Error('offline'));
        await act(async () => replies.c1.reject(new ApiError('stage was removed', 409)));
        expect(column('New')).toBe('New2Card c1Card c2');
        expect(column('Checked')).toBe('Checked0');
        expect(alerts()).toEqual(['stage was removed', 'offline']);

        replies.c1 = deferred<Card>();
        await drag('Card c1', 'Done');
        expect(mocked.patchCard).toHaveBeenCalledTimes(2);
        expect(alerts()).not.toContain('stage was removed');
        expect(column('Done')).toBe('Done1Card c1');
    });

    test('a failure shows where the server has the card now, if somebody else moved it', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        cards.ct1 = [card('c1', {stage_id: 's3'}), card('c2')];
        await act(async () => replies.c1.reject(new Error('no')));
        expect(column('Done')).toBe('Done1Card c1');
    });

    test('a second move while the first is saving is ignored, and works afterwards', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        await drag('Card c1', 'Done');
        expect(mocked.patchCard).toHaveBeenCalledTimes(1);
        expect(column('Checked')).toBe('Checked1Card c1');

        cards.ct1 = [card('c1', {stage_id: 's2'}), card('c2')];
        await act(async () => replies.c1.resolve(card('c1', {stage_id: 's2'})));
        replies.c1 = deferred<Card>();
        await drag('Card c1', 'Done');
        expect(mocked.patchCard.mock.calls[1]).toEqual(['c1', {stage_id: 's3'}]);
        expect(column('Done')).toBe('Done1Card c1');
    });

    test('two cards at once: one failure does not touch the other', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        await drag('Card c2', 'Done');
        expect(mocked.patchCard).toHaveBeenCalledTimes(2);
        await act(async () => replies.c1.reject(new Error('refused')));
        expect(column('New')).toBe('New1Card c1');
        expect(column('Done')).toBe('Done1Card c2');

        cards.ct1 = [card('c1'), card('c2', {stage_id: 's3'})];
        await act(async () => replies.c2.resolve(card('c2', {stage_id: 's3'})));
        expect(column('Done')).toBe('Done1Card c2');
        expect(alerts()).toEqual(['refused']);
    });

    test('a list that arrives during a move and still has the old stage does not pull the card back', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        const reads = mocked.listCards.mock.calls.length;
        cards.ct1 = [card('c1'), card('c2'), card('c3')];
        await click('Edit type');
        await click('Cancel');
        expect(mocked.listCards.mock.calls.length).toBeGreaterThan(reads);
        expect(column('New')).toBe('New2Card c2Card c3');
        expect(column('Checked')).toBe('Checked1Card c1');
    });

    test('type switch during a move: a success does not touch the other type; back again shows the new stage', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        await pick('ct2');
        cards.ct1 = [card('c1', {stage_id: 's2'}), card('c2')];
        await act(async () => replies.c1.resolve(card('c1', {stage_id: 's2'})));
        expect(has('Card k1')).toBe(true);
        expect(has('Card c1')).toBe(false);
        await pick('ct1');
        expect(column('Checked')).toBe('Checked1Card c1');
    });

    test('type switch during a move: the failure is told on the type it belongs to', async () => {
        await mount();
        await drag('Card c1', 'Checked');
        await pick('ct2');
        await act(async () => replies.c1.reject(new Error('refused')));
        expect(alerts()).toEqual([]);
        await pick('ct1');
        expect(alerts()).toEqual(['refused']);
        expect(column('New')).toBe('New2Card c1Card c2');
    });

    test('a click on a board card opens it', async () => {
        await mount();
        await click('Card c2');
        expect(openTitle()).toBe('Card c2');
        expect(window.location.search).toBe('?card=c2');
    });
});

describe('type form', () => {
    test('creating selects the new type at once, though the reload fails', async () => {
        const fresh = type('ct9', 'Vehicles', {stages: STAGES});
        mocked.createCardType.mockResolvedValue(fresh);
        await mount();
        await click('New type');
        change('Name', 'Vehicles');
        mocked.listCardTypes.mockRejectedValueOnce(new Error('offline'));
        await click('Create');
        expect(mocked.createCardType.mock.calls[0][0]).toBe('t');
        expect(dialog()).toBeNull();
        expect(shownType()).toBe('ct9');
        expect(typeNames()).toEqual(['Leases', 'Tickets', 'Vehicles']);
        expect(mocked.listCards).toHaveBeenLastCalledWith('ct9');
    });

    test('editing replaces the type instead of adding it twice, and its cards are read again', async () => {
        await mount();
        mocked.putCardType.mockResolvedValue({...leases, name: 'Rentals', version: 2});
        await click('Edit type');
        change('Name', 'Rentals');
        mocked.listCardTypes.mockRejectedValueOnce(new Error('offline'));
        const reads = mocked.listCards.mock.calls.length;
        await click('Save');
        expect(typeNames()).toEqual(['Rentals', 'Tickets']);
        expect(mocked.listCards.mock.calls.length).toBeGreaterThan(reads);
    });

    test('after a conflict the form stays; closing it reloads, so the next edit has the new version', async () => {
        await mount();
        mocked.putCardType.mockRejectedValue(new ApiError('changed by someone else', 409));
        await click('Edit type');
        await click('Save');
        expect(alerts()).toEqual(['changed by someone else']);
        expect(mocked.putCardType.mock.calls[0][1].version).toBe(1);

        types.t = [{...leases, name: 'Leases 2', version: 2}, tickets];
        await click('Cancel');
        expect(typeNames()).toEqual(['Leases 2', 'Tickets']);
        await click('Edit type');
        await click('Save');
        expect(mocked.putCardType.mock.calls[1][1].version).toBe(2);
    });

    // The server sorts types by name, so a colleague's new type can come first.
    test('closing the form keeps the type on screen although another type now sorts first', async () => {
        await mount();
        await click('Edit type');
        types.t = [type('ct0', 'Assets'), ...types.t];
        await click('Cancel');
        expect(typeNames()).toEqual(['Assets', 'Leases', 'Tickets']);
        expect(shownType()).toBe('ct1');
    });

    test('a team switch takes the form away', async () => {
        await mount();
        await click('New type');
        expect(dialog()).not.toBeNull();
        await switchTeam('u');
        expect(dialog()).toBeNull();
    });

    test('a type saved after the team was switched does not show up in the new team', async () => {
        const saved = deferred<CardType>();
        mocked.createCardType.mockReturnValueOnce(saved.promise);
        await mount();
        await click('New type');
        change('Name', 'Vehicles');
        await click('Create');
        await switchTeam('u');
        mocked.listCardTypes.mockRejectedValueOnce(new Error('offline'));
        await act(async () => saved.resolve(type('ct9', 'Vehicles')));
        expect(typeNames()).toEqual(['Visitors']);
        expect(shownType()).toBe('cu1');
    });
});

describe('Table and Board tabs', () => {
    const KEY = 'wb.cards.view.ct1';
    const pressed = () => ['Table', 'Board'].filter((n) => has(n) && button(n).getAttribute('aria-pressed') === 'true');

    test('stored per type, survives a remount, and the selected type is not stored', async () => {
        types.t = [leases, type('ct2', 'Tickets', {stages: STAGES})];
        await mount();
        expect(pressed()).toEqual(['Table']);
        await click('Board');
        expect(localStorage.getItem(KEY)).toBe('board');
        await pick('ct2');
        expect(pressed()).toEqual(['Table']);
        expect(Object.keys(localStorage)).toEqual([KEY]);

        cleanup();
        await mount();
        expect(shownType()).toBe('ct1');
        expect(pressed()).toEqual(['Board']);
        expect(screen.getByRole('region', {name: 'New'})).toBeTruthy();
        await click('Table');
        expect(localStorage.getItem(KEY)).toBe('table');
        expect(screen.queryByRole('region', {name: 'New'})).toBeNull();
    });

    test('no stages: no tabs, and a stored board still gives the table', async () => {
        localStorage.setItem('wb.cards.view.ct2', 'board');
        await mount();
        await pick('ct2');
        expect(has('Table')).toBe(false);
        expect(has('Board')).toBe(false);
        expect(screen.getByRole('table')).toBeTruthy();
        expect(has('Card k1')).toBe(true);
    });

    test.each(['', 'Board', 'grid', '{"a":1}'])('unknown stored value %p gives the table', async (value) => {
        localStorage.setItem(KEY, value);
        await mount();
        expect(pressed()).toEqual(['Table']);
        expect(screen.getByRole('table')).toBeTruthy();
    });

    test('storage that throws: the screen works and the choice lasts for the session', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        await mount();
        expect(pressed()).toEqual(['Table']);
        await click('Board');
        expect(pressed()).toEqual(['Board']);
        await pick('ct2');
        await pick('ct1');
        expect(pressed()).toEqual(['Board']);
    });
});
