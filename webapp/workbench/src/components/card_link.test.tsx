// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react';

import {useCardLink} from './card_link';

const go = (url: string) => act(() => {
    window.history.pushState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
});

beforeEach(() => window.history.replaceState({}, '', '/loft/cards'));

test('reads, writes and follows ?card=, keeping other parameters', () => {
    window.history.replaceState({}, '', '/loft/cards?x=1&card=c1');
    const {result} = renderHook(() => useCardLink('t'));
    expect(result.current.cardId).toBe('c1');

    go('/loft/cards?x=1&card=c2');
    expect(result.current.cardId).toBe('c2');

    act(() => result.current.closeCard('c1'));
    expect(result.current.cardId).toBe('c2');

    act(() => result.current.closeCard('c2'));
    expect(result.current.cardId).toBe('');
    expect(window.location.search).toBe('?x=1');

    act(() => result.current.openCard('c3'));
    expect(window.location.search).toBe('?x=1&card=c3');
});

test('a team switch drops the card', () => {
    window.history.replaceState({}, '', '/loft/cards?card=c1');
    const {result, rerender} = renderHook((team) => useCardLink(team), {initialProps: 't'});
    rerender('u');
    expect(result.current.cardId).toBe('');
    expect(window.location.search).toBe('');
});
