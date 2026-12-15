// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import TrackerMain, {setHostStore} from './components/tracker_main';
import {pluginId} from './manifest';
import {wsHandlers} from './store';

type HostStore = Parameters<typeof setHostStore>[0];

type Registry = {
    registerProduct(...args: unknown[]): string;
    registerWebSocketEventHandler?(event: string, handler: (msg: {data?: unknown}) => void): void;
};

const TrackerIcon = () => <i className='icon icon-checkbox-multiple-marked-outline'/>;

export class Plugin {
    initialize(registry: Registry, store?: HostStore) {
        setHostStore(store ?? null);
        registry.registerProduct(
            '/tracker', // baseURL
            <TrackerIcon/>, // switcherIcon
            'Tracker', // switcherText
            '/tracker', // switcherLinkURL
            TrackerMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped: host prefixes /:team to baseURL and switcherLinkURL
        );
        for (const [event, handler] of Object.entries(wsHandlers)) {
            registry.registerWebSocketEventHandler?.(event, handler);
        }
    }

    uninitialize() {}
}

declare global {
    interface Window {
        registerPlugin(id: string, plugin: Plugin): void;
    }
}

window.registerPlugin(pluginId, new Plugin());
