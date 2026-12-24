// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render} from '@testing-library/react';
import React from 'react';

type IndexModule = typeof import('./index');

// Loads index and the CardsMain module in one isolated registry, so component identity is comparable.
function initialize(times = 1) {
    window.registerPlugin = jest.fn();
    const registerProduct = jest.fn();
    let cardsMain: unknown;
    jest.isolateModules(() => {
        const {Plugin} = require('./index') as IndexModule;
        cardsMain = require('./components/cards_main').default;
        const plugin = new Plugin();
        for (let i = 0; i < times; i++) {
            plugin.initialize({registerProduct});
        }
    });
    return {calls: registerProduct.mock.calls as unknown[][], cardsMain};
}

const iconClass = (call: unknown[]) => render(<>{call[1] as React.ReactNode}</>).container.querySelector('i')?.className;

describe('/cards registration', () => {
    test('exactly thirteen products, Cards twelfth, the first eleven where they were', () => {
        const {calls} = initialize();
        expect(calls.map((c) => c[0])).toEqual(['/tracker', '/docs', '/drive', '/calendar', '/planner', '/inbox', '/contacts', '/crm', '/recruiting', '/inventory', '/office', '/cards', '/surveys']);
        expect(calls.filter((c) => c[0] === '/cards' || c[2] === 'Cards')).toHaveLength(1);
    });

    test('route, link, name and component', () => {
        const {calls, cardsMain} = initialize();
        const [base, , text, link, main] = calls[11];
        expect([base, text, link]).toEqual(['/cards', 'Cards', '/cards']);
        expect(typeof cardsMain).toBe('function');
        expect(main).toBe(cardsMain);
    });

    test('the icon is icon-layers-outline and no other product has it', () => {
        const {calls} = initialize();
        const icons = calls.map(iconClass);
        expect(icons[11]).toBe('icon icon-layers-outline');
        expect(new Set(icons).size).toBe(13);
    });

    test('layout arguments equal those of Office, in number and value', () => {
        const {calls} = initialize();
        const office = calls.find((c) => c[0] === '/office')!;
        expect(calls[11].slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        expect(calls[11].slice(5)).toEqual(office.slice(5));
        expect(calls[11]).toHaveLength(office.length);
    });

    test('a second initialize repeats the same order', () => {
        const {calls} = initialize(2);
        expect(calls).toHaveLength(26);
        expect(calls[24][0]).toBe('/cards');
        expect(calls.slice(13).map((c) => c[0])).toEqual(calls.slice(0, 13).map((c) => c[0]));
    });
});
