// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render} from '@testing-library/react';
import React from 'react';

type IndexModule = typeof import('./index');

// Loads index and the SurveysMain module in one isolated registry, so component identity is comparable.
function initialize(run: (plugin: InstanceType<IndexModule['Plugin']>, registry: {registerProduct: jest.Mock}) => void = (plugin, registry) => plugin.initialize(registry)) {
    const registerPlugin = jest.fn();
    window.registerPlugin = registerPlugin;
    const registerProduct = jest.fn();
    let surveysMain: unknown;
    jest.isolateModules(() => {
        const {Plugin} = require('./index') as IndexModule;
        surveysMain = require('./components/surveys_main').default;
        run(new Plugin(), {registerProduct});
    });
    return {calls: registerProduct.mock.calls as unknown[][], surveysMain, registerPlugin};
}

const NAMES = [
    ['/tracker', 'Tracker'],
    ['/docs', 'Documents'],
    ['/drive', 'Drive'],
    ['/calendar', 'Calendar'],
    ['/planner', 'Planner'],
    ['/inbox', 'Inbox'],
    ['/contacts', 'Contacts'],
    ['/crm', 'CRM'],
    ['/recruiting', 'Recruiting'],
    ['/inventory', 'Inventory'],
    ['/office', 'Office'],
    ['/cards', 'Cards'],
    ['/surveys', 'Surveys'],
];

const iconClass = (call: unknown[]) => render(<>{call[1] as React.ReactNode}</>).container.querySelector('i')?.className;

describe('/surveys registration', () => {
    test('thirteen products by route and name, Surveys last, and each links to its own route', () => {
        const {calls} = initialize();
        expect(calls.map((c) => [c[0], c[2]])).toEqual(NAMES);
        expect(calls.map((c) => c[3])).toEqual(NAMES.map(([route]) => route));
    });

    test('opens the Surveys screen, which no other product does', () => {
        const {calls, surveysMain} = initialize();
        expect(typeof surveysMain).toBe('function');
        expect(calls.filter((c) => c[4] === surveysMain).map((c) => c[0])).toEqual(['/surveys']);
    });

    test('the icon is icon-chart-bar and no other product has it', () => {
        const icons = initialize().calls.map(iconClass);
        expect(icons.filter((i) => i === 'icon icon-chart-bar')).toHaveLength(1);
        expect(icons[12]).toBe('icon icon-chart-bar');
    });

    test('layout arguments equal those of Cards, in number and value', () => {
        const {calls} = initialize();
        expect(calls[12].slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        expect(calls[12]).toHaveLength(calls[11].length);
    });

    test('a second initialize, also after uninitialize, registers the same thirteen again', () => {
        const {calls} = initialize((plugin, registry) => {
            plugin.initialize(registry);
            expect(() => plugin.uninitialize()).not.toThrow();
            expect(registry.registerProduct).toHaveBeenCalledTimes(13);
            plugin.initialize(registry);
        });
        expect(calls).toHaveLength(26);
        expect(calls.slice(13).map((c) => [c[0], c[2]])).toEqual(NAMES);
        expect(calls[25][4]).toBe(calls[12][4]);
    });

    test('a host without products still starts, and loading the file registers one plugin', () => {
        const {calls, registerPlugin} = initialize((plugin) => {
            expect(() => plugin.initialize({})).not.toThrow();
        });
        expect(calls).toHaveLength(0);
        expect(registerPlugin).toHaveBeenCalledTimes(1);
    });
});
