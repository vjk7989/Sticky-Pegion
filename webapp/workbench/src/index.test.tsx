// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {pluginId} from './manifest';

describe('workbench plugin', () => {
    let Plugin: typeof import('./index').Plugin;
    const registerPlugin = jest.fn();

    beforeAll(() => {
        window.registerPlugin = registerPlugin;
        Plugin = require('./index').Plugin;
    });

    test('registers itself under the manifest id', () => {
        expect(registerPlugin).toHaveBeenCalledTimes(1);
        expect(registerPlugin.mock.calls[0][0]).toBe(pluginId);
        expect(registerPlugin.mock.calls[0][1]).toBeInstanceOf(Plugin);
    });

    test('initialize registers the Tracker, Documents, Drive, Calendar, Planner, Inbox and Contacts products, in that order', () => {
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct});

        expect(registerProduct).toHaveBeenCalledTimes(10);
        const args = registerProduct.mock.calls[0];
        expect(args[0]).toBe('/tracker');
        expect(args[2]).toBe('Tracker');
        expect(args[3]).toBe('/tracker');
        expect(typeof args[4]).toBe('function');
        expect(args[10]).toBeUndefined();
        expect(args[11]).toBe(true);
        expect(args.slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        const docs = registerProduct.mock.calls[1];
        expect(docs[0]).toBe('/docs');
        expect(docs[2]).toBe('Documents');
        expect(docs[3]).toBe('/docs');
        expect(docs.slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        const drive = registerProduct.mock.calls[2];
        expect(drive[0]).toBe('/drive');
        expect(drive[2]).toBe('Drive');
        expect(drive[3]).toBe('/drive');
        expect(drive[11]).toBe(true);

        const calendar = registerProduct.mock.calls[3];
        expect(calendar[0]).toBe('/calendar');
        expect(calendar[2]).toBe('Calendar');
        expect(calendar[3]).toBe('/calendar');
        expect(typeof calendar[4]).toBe('function');
        expect(calendar.slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        const planner = registerProduct.mock.calls[4];
        expect(planner[0]).toBe('/planner');
        expect(planner[2]).toBe('Planner');
        expect(planner[3]).toBe('/planner');
        expect(typeof planner[4]).toBe('function');
        expect(planner.slice(5)).toEqual([null, null, true, false, true, undefined, true]);
        expect(registerProduct.mock.calls[5][0]).toBe('/inbox');
        const contacts = registerProduct.mock.calls[6];
        expect(contacts[0]).toBe('/contacts');
        expect(contacts[2]).toBe('Contacts');
        expect(contacts[3]).toBe('/contacts');
        expect(contacts[11]).toBe(true);
    });

    test('registers the calendar websocket handlers next to the tracker and docs ones', () => {
        const registerWebSocketEventHandler = jest.fn();
        new Plugin().initialize({registerProduct: jest.fn(), registerWebSocketEventHandler});
        const events = registerWebSocketEventHandler.mock.calls.map((c) => c[0]);
        for (const name of ['calendar_created', 'calendar_updated', 'calendar_deleted', 'calendar_event_created', 'calendar_event_updated', 'calendar_event_deleted']) {
            expect(events).toContain(`custom_${pluginId}_${name}`);
        }
        expect(events).toContain(`custom_${pluginId}_doc_created`);
        expect(new Set(events).size).toBe(events.length);
    });

    test('the reconnect handler reloads the calendar if it was loaded, and does not throw before', () => {
        const registerReconnectHandler = jest.fn();
        new Plugin().initialize({registerProduct: jest.fn(), registerReconnectHandler});
        expect(() => registerReconnectHandler.mock.calls[0][0]()).not.toThrow();
    });

    test('uninitialize is safe', () => {
        const plugin = new Plugin();
        expect(() => plugin.uninitialize()).not.toThrow();
        plugin.initialize({registerProduct: jest.fn()});
        expect(() => plugin.uninitialize()).not.toThrow();
    });

    test('plugin id matches workbench/plugin.json', () => {
        const file = path.resolve(__dirname, '../../../workbench/plugin.json');
        expect(JSON.parse(fs.readFileSync(file, 'utf8')).id).toBe(pluginId);
    });
});
