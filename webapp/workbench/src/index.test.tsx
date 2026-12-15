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

    test('initialize registers the Tracker, Documents and Inbox products, in that order', () => {
        const registerProduct = jest.fn();
        new Plugin().initialize({registerProduct});

        expect(registerProduct).toHaveBeenCalledTimes(3);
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
        expect(registerProduct.mock.calls[2][0]).toBe('/inbox');
        expect(docs.slice(5)).toEqual([null, null, true, false, true, undefined, true]);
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
