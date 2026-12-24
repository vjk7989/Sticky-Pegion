// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {render} from '@testing-library/react';

type IndexModule = typeof import('./index');
type Action = (channel: {id: string; team_id: string; display_name: string}) => void;

function initialize(maxFileSize?: string) {
    window.registerPlugin = jest.fn();
    const registry = {registerProduct: jest.fn(), registerRootComponent: jest.fn(), registerChannelHeaderButtonAction: jest.fn()};
    const openRecorder = jest.fn();
    const store = {getState: () => ({entities: {general: {config: {MaxFileSize: maxFileSize}}}})};
    let panel: unknown;
    jest.isolateModules(() => {
        jest.doMock('./recorder', () => ({...jest.requireActual('./recorder'), openRecorder}));
        const {Plugin} = require('./index') as IndexModule;
        panel = require('./components/recorder_panel').default;
        new Plugin().initialize(registry, store as unknown as Parameters<InstanceType<IndexModule['Plugin']>['initialize']>[1]);
    });
    return {registry, openRecorder, panel};
}

describe('screen recorder registration', () => {
    afterEach(() => {
        delete (window as {MediaRecorder?: unknown}).MediaRecorder;
        delete (navigator as {mediaDevices?: unknown}).mediaDevices;
    });

    test('registers neither button nor panel when the browser cannot record', () => {
        const {registry} = initialize();
        expect(registry.registerRootComponent).not.toHaveBeenCalled();
        expect(registry.registerChannelHeaderButtonAction).not.toHaveBeenCalled();
        expect(registry.registerProduct).toHaveBeenCalledTimes(13);
    });

    describe('when the browser can record', () => {
        beforeEach(() => {
            (window as {MediaRecorder?: unknown}).MediaRecorder = function MediaRecorder() {};
            Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: {getDisplayMedia: jest.fn()}});
        });

        test('registers the panel and one header button', () => {
            const {registry, panel} = initialize();
            expect(registry.registerRootComponent.mock.calls).toEqual([[panel]]);
            expect(registry.registerChannelHeaderButtonAction).toHaveBeenCalledTimes(1);
            const [icon, , dropdownText, tooltipText] = registry.registerChannelHeaderButtonAction.mock.calls[0];
            expect(render(icon).container.querySelector('i.icon.icon-record-circle-outline')).not.toBeNull();
            expect([dropdownText, tooltipText]).toEqual(['Record your screen', 'Record your screen']);
        });

        test('a click opens the recorder for that channel with the server file limit', () => {
            const {registry, openRecorder} = initialize('52428800');
            const action = registry.registerChannelHeaderButtonAction.mock.calls[0][1] as Action;
            action({id: 'c1', team_id: 't1', display_name: 'Town Square'});
            expect(openRecorder).toHaveBeenLastCalledWith({id: 'c1', teamId: 't1', name: 'Town Square'}, 52428800);

            // A direct message has no team, and no name until the other person's profile is loaded.
            action({id: 'c2', team_id: '', display_name: ''});
            expect(openRecorder).toHaveBeenLastCalledWith({id: 'c2', teamId: '', name: 'this conversation'}, 52428800);
        });
    });
});
