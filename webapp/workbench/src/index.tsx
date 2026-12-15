// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {pluginId} from './manifest';

type Registry = {
    registerProduct(...args: unknown[]): string;
};

const MainPlaceholder = () => <div>{'Tracker - coming soon'}</div>;

const TrackerIcon = () => <i className='icon icon-checkbox-multiple-marked-outline'/>;

export class Plugin {
    initialize(registry: Registry) {
        registry.registerProduct(
            '/tracker', // baseURL
            <TrackerIcon/>, // switcherIcon
            'Tracker', // switcherText
            '/tracker', // switcherLinkURL
            MainPlaceholder, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped: host prefixes /:team to baseURL and switcherLinkURL
        );
    }

    uninitialize() {}
}

declare global {
    interface Window {
        registerPlugin(id: string, plugin: Plugin): void;
    }
}

window.registerPlugin(pluginId, new Plugin());
