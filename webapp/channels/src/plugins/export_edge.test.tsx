// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {execFileSync} from 'child_process';
import fs from 'fs';
import path from 'path';

import React from 'react';

import PigeonLoader from 'components/pigeon_loader';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import './export';

jest.mock('utils/message_html_to_component');

const exportPath = path.join(__dirname, 'export.ts');
const repoRoot = path.resolve(__dirname, '../../../..');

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

function headExport(): string | null {
    try {
        return execFileSync('git', ['show', 'HEAD:webapp/channels/src/plugins/export.ts'], {cwd: repoRoot, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024}).replace(/\r\n/g, '\n');
    } catch {
        return null;
    }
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
    const head = headExport();

    test('every key exported at HEAD is still on window.Components and defined', () => {
        const baseline = head ? componentsBlockKeys(head) : [];
        const keys = Object.keys((window as any).Components);

        // Guards against a silent pass when HEAD already has PigeonLoader or git is missing.
        const fallback = ['Textbox', 'Timestamp', 'ChannelInviteModal', 'ChannelMembersModal', 'ChannelNotificationsModal',
            'EditChannelHeaderModal', 'Avatar', 'imageURLForUser', 'BotBadge', 'StartTrialFormModal', 'ThreadViewer',
            'PostMessagePreview', 'AdvancedTextEditor', 'DatePicker', 'MenuItem', 'MenuSeparator',
            'AccessControlTableEditor', 'AccessControlCELEditor'];
        for (const key of new Set([...baseline, ...fallback])) {
            expect(keys).toContain(key);
            expect((window as any).Components[key]).toBeDefined();
        }
    });

    test('the only window.Components key added is PigeonLoader', () => {
        const current = componentsBlockKeys(source);
        const baseline = head ? componentsBlockKeys(head) : current.filter((k) => k !== 'PigeonLoader');

        expect(current.filter((k) => !baseline.includes(k))).toEqual(baseline.includes('PigeonLoader') ? [] : ['PigeonLoader']);
        expect(baseline.filter((k) => !current.includes(k))).toEqual([]);
        expect(current.filter((k) => k === 'PigeonLoader')).toHaveLength(1);
    });

    test('runtime keys match the source block, so nothing else is attached', () => {
        expect(Object.keys((window as any).Components).sort()).toEqual(componentsBlockKeys(source).sort());
    });

    test('the Window.Components type lists PigeonLoader as typeof PigeonLoader, alongside every runtime key', () => {
        expect(source).toMatch(/^ {8}PigeonLoader: typeof PigeonLoader;$/m);
        expect(typeBlockKeys(source).sort()).toEqual(componentsBlockKeys(source).sort());
    });

    test('export.ts differs from HEAD only by the PigeonLoader import, type line and value line', () => {
        if (!head) {
            return;
        }
        const before = head.split('\n');
        const after = source.split('\n');
        const added = after.filter((line) => !before.includes(line));
        const removed = before.filter((line) => !after.includes(line));

        expect(removed).toEqual([]);
        expect(added.sort()).toEqual([
            "import PigeonLoader from 'components/pigeon_loader';",
            '        PigeonLoader: typeof PigeonLoader;',
            '    PigeonLoader,',
        ].sort());
    });
});
