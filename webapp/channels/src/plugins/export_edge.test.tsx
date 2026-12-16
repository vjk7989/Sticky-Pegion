// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import PigeonLoader from 'components/pigeon_loader';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import './export';

import earlierKeys from './export_components_keys.fixture.json';

jest.mock('utils/message_html_to_component');

const exportPath = path.join(__dirname, 'export.ts');

function componentsBlockKeys(source: string): string[] {
    const block = (/^window\.Components = \{\n([\s\S]*?)\n\};/m).exec(source);
    expect(block).not.toBeNull();
    return block![1].split('\n').
        map((line) => line.trim().replace(/,$/, '')).
        filter((line) => line && !line.startsWith('//')).
        map((line) => line.split(':')[0].trim());
}

function typeBlockKeys(source: string): string[] {
    const block = (/^ {4}Components: \{\n([\s\S]*?)\n {4}\};/m).exec(source);
    expect(block).not.toBeNull();
    return block![1].split('\n').
        map((line) => line.trim()).
        filter((line) => line && !line.startsWith('//')).
        map((line) => line.split(':')[0].trim());
}

describe('window.Components.PigeonLoader (3b.1.8a)', () => {
    const components = (window as any).Components;

    test('is the very PigeonLoader component, not a wrapper', () => {
        expect(components.PigeonLoader).toBe(PigeonLoader);
        expect(typeof components.PigeonLoader).toBe('function');
    });

    test('renders when a plugin uses it under the host intl provider with size 24', () => {
        const Loader = (window as any).Components.PigeonLoader;
        const {container} = renderWithContext(<Loader size={24}/>);

        expect(screen.getByRole('status', {name: 'Loading Icon'})).toBeInTheDocument();
        const svg = container.querySelector('svg')!;
        expect(svg).toHaveAttribute('width', '24');
        expect(svg).toHaveAttribute('height', '24');
    });

    test('renders with no props at the default 48px', () => {
        const Loader = (window as any).Components.PigeonLoader;
        const {container} = renderWithContext(<Loader/>);

        expect(container.querySelector('svg')).toHaveAttribute('width', '48');
    });

    test('passes a plugin className through', () => {
        const Loader = (window as any).Components.PigeonLoader;
        renderWithContext(<Loader className='plugin-loader'/>);

        expect(screen.getByRole('status')).toHaveClass('PigeonLoader', 'plugin-loader');
    });
});

describe('window.Components keeps every earlier key (3b.1.8a)', () => {
    const source = fs.readFileSync(exportPath, 'utf8').replace(/\r\n/g, '\n');

    test('every earlier key (committed fixture) is still on window.Components and defined', () => {
        const keys = Object.keys((window as any).Components);

        expect(earlierKeys.length).toBeGreaterThan(0);
        for (const key of earlierKeys) {
            expect(keys).toContain(key);
            expect((window as any).Components[key]).toBeDefined();
        }
    });

    test('the only window.Components key added to the earlier ones is PigeonLoader', () => {
        const current = componentsBlockKeys(source);

        expect(current.filter((k) => !earlierKeys.includes(k))).toEqual(['PigeonLoader']);
        expect(earlierKeys.filter((k) => !current.includes(k))).toEqual([]);
        expect(current.filter((k) => k === 'PigeonLoader')).toHaveLength(1);
    });

    test('runtime keys match the source block, so nothing else is attached', () => {
        expect(Object.keys((window as any).Components).sort()).toEqual(componentsBlockKeys(source).sort());
    });

    test('the Window.Components type lists PigeonLoader as typeof PigeonLoader, alongside every runtime key', () => {
        expect(source).toMatch(/^ {8}PigeonLoader: typeof PigeonLoader;$/m);
        expect(typeBlockKeys(source).sort()).toEqual(componentsBlockKeys(source).sort());
    });

    test('export.ts contains the PigeonLoader import, type line and value line', () => {
        const lines = source.split('\n');

        expect(lines).toContain("import PigeonLoader from 'components/pigeon_loader';");
        expect(lines).toContain('        PigeonLoader: typeof PigeonLoader;');
        expect(lines).toContain('    PigeonLoader,');
    });
});
