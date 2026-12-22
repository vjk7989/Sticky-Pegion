// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react';

import {useCardLink} from './card_link';

type HostWindow = {WebappUtils?: {browserHistory?: unknown}};
const setHistory = (browserHistory?: unknown) => {
    (window as unknown as HostWindow).WebappUtils = {browserHistory};
};

const setUrl = (url: string) => window.history.replaceState({}, '', url);
const popstate = (url: string) => act(() => {
    setUrl(url);
    window.dispatchEvent(new PopStateEvent('popstate'));
});
const address = () => window.location.pathname + window.location.search + window.location.hash;
const start = (url: string, team = 't') => {
    setUrl(url);
    return renderHook((id: string) => useCardLink(id), {initialProps: team});
};

afterEach(() => {
    delete (window as unknown as HostWindow).WebappUtils;
    setUrl('/');
    jest.restoreAllMocks();
});

test.each([
    ['', ''],
    ['?card', ''],
    ['?card=', ''],
    ['?Card=c1', ''],
    ['?mycard=c1', ''],
    ['?card=c1&card=c2', 'c1'],
    ['?card=a%2Fb%3Fc%26d', 'a/b?c&d'],
])('reads %p as %p', (search, id) => {
    expect(start(`/loft/cards${search}`).result.current.cardId).toBe(id);
});

test('opening and closing keeps path, hash and other parameters, and adds no history entry', () => {
    const {result} = start('/loft/cards?x=1&x=2&y=#top');
    const entries = window.history.length;
    act(() => result.current.openCard('c1'));
    expect(address()).toBe('/loft/cards?x=1&x=2&y=&card=c1#top');
    act(() => result.current.closeCard('c1'));
    expect(address()).toBe('/loft/cards?x=1&x=2&y=#top');
    expect(result.current.cardId).toBe('');
    expect(window.history.length).toBe(entries);
});

test('an id with special characters survives the address', () => {
    const {result} = start('/loft/cards');
    act(() => result.current.openCard('a&b=c#d/é'));
    expect(new URLSearchParams(window.location.search).get('card')).toBe('a&b=c#d/é');
    expect(window.location.hash).toBe('');
    act(() => result.current.closeCard('a&b=c#d/é'));
    expect(address()).toBe('/loft/cards');
});

test('opening one card after another replaces the parameter instead of adding one', () => {
    const {result} = start('/loft/cards?card=c1');
    act(() => result.current.openCard('c2'));
    expect(address()).toBe('/loft/cards?card=c2');
});

test('closing looks at the address, not at the shown card: a newer link stays', () => {
    const {result} = start('/loft/cards?card=c1');
    setUrl('/loft/cards?card=c2'); // the event for it has not been handled yet
    act(() => result.current.closeCard('c1'));
    expect(address()).toBe('/loft/cards?card=c2');
});

test('back and forward are followed in both directions, also to no card', () => {
    const {result} = start('/loft/cards?card=c1');
    popstate('/loft/cards');
    expect(result.current.cardId).toBe('');
    popstate('/loft/cards?card=c1');
    expect(result.current.cardId).toBe('c1');
});

test('with the host history: follows listen, writes through replace, and stops listening on unmount', () => {
    let notify!: () => void;
    const unlisten = jest.fn();
    const replace = jest.fn((url: string) => setUrl(url));
    setHistory({
        listen: (cb: () => void) => {
            notify = cb;
            return unlisten;
        },
        replace,
    });
    const {result, unmount} = start('/loft/cards?x=1#h');
    act(() => result.current.openCard('c1'));
    expect(replace.mock.calls).toEqual([['/loft/cards?x=1&card=c1#h']]);

    setUrl('/loft/cards?card=c2');
    act(() => notify());
    expect(result.current.cardId).toBe('c2');
    expect(unlisten).not.toHaveBeenCalled();
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
});

test.each([
    ['replace is missing', {listen: () => () => {}}],
    ['replace throws', {listen: () => () => {},
        replace: () => {
            throw new Error('blocked');
        }}],
])('host history whose %s: the browser history is written, keeping its state', (_, history) => {
    setHistory(history);
    const {result} = start('/loft/cards');
    window.history.replaceState({key: 'k'}, '', '/loft/cards');
    act(() => result.current.openCard('c1'));
    expect(address()).toBe('/loft/cards?card=c1');
    expect(window.history.state).toEqual({key: 'k'});
    expect(result.current.cardId).toBe('c1');
});

test('a host listen that returns nothing does not break unmounting', () => {
    setHistory({listen: () => undefined});
    const {unmount} = start('/loft/cards');
    expect(() => unmount()).not.toThrow();
});

test('without a host history the popstate listener is removed on unmount', () => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    const {unmount} = start('/loft/cards');
    const added = add.mock.calls.filter(([name]) => name === 'popstate').map(([, cb]) => cb);
    expect(added).toHaveLength(1);
    unmount();
    expect(remove.mock.calls.filter(([name]) => name === 'popstate').map(([, cb]) => cb)).toEqual(added);
});

test('a team switch never shows the old card with the new team, not even for one render', () => {
    const seen: string[] = [];
    setUrl('/loft/cards?x=1&card=c1#h');
    const {rerender} = renderHook((team: string) => {
        const link = useCardLink(team);
        seen.push(`${team}:${link.cardId}`);
        return link;
    }, {initialProps: 't'});
    rerender('u');
    expect(seen).toContain('t:c1');
    expect(seen).not.toContain('u:c1');
    expect(address()).toBe('/loft/cards?x=1#h');
    rerender('t');
    expect(seen[seen.length - 1]).toBe('t:');
});

test('the first team to become known is not a team switch: the card stays', () => {
    const {result, rerender} = start('/loft/cards?card=c1', '');
    rerender('t');
    expect(result.current.cardId).toBe('c1');
    expect(address()).toBe('/loft/cards?card=c1');
});

test('links still work after a team switch', () => {
    const {result, rerender} = start('/loft/cards?card=c1');
    rerender('u');
    popstate('/other/cards?card=v1');
    expect(result.current.cardId).toBe('v1');
    act(() => result.current.closeCard('v1'));
    expect(address()).toBe('/other/cards');
});
