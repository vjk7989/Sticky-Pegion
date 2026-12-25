// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {calendarWsHandlers, reloadCalendarIfLoaded} from './calendar_store';
import {callsWsHandlers} from './calls_presence';
import {listProjects} from './client';
import CalendarMain from './components/calendar_main';
import CardsMain from './components/cards_main';
import ContactsMain from './components/contacts_main';
import CrmMain from './components/crm_main';
import DocsMain from './components/docs_main';
import DriveMain from './components/drive_main';
import InboxMain from './components/inbox_main';
import InventoryMain from './components/inventory_main';
import OfficeMain from './components/office_main';
import PlannerMain from './components/planner_main';
import RecorderPanel from './components/recorder_panel';
import RecruitingMain from './components/recruiting_main';
import SurveysMain from './components/surveys_main';
import TrackerMain, {setHostStore} from './components/tracker_main';
import {docsWsHandlers, reloadDocsIfLoaded} from './docs_store';
import {reloadInboxIfLoaded} from './inbox_store';
import {issueWsHandlers, reloadIssueDetails} from './issue_events';
import {linkifyIssueKeys} from './linkify';
import {pluginId} from './manifest';
import {isSupported, openRecorder} from './recorder';
import {roomsWsHandlers} from './rooms_store';
import {dispatch, getState, resync, wsHandlers} from './store';

type HostStore = Parameters<typeof setHostStore>[0];

type HostEntities = {
    entities?: {
        teams?: {currentTeamId?: string; teams?: Record<string, {name?: string}>};
        channels?: {channels?: Record<string, {team_id?: string}>};
        general?: {config?: {MaxFileSize?: string}};
    };
};

type Registry = {
    registerProduct?(...args: unknown[]): string;
    registerWebSocketEventHandler?(event: string, handler: (msg: {data?: unknown}) => void): void;
    registerReconnectHandler?(handler: () => void): void;
    registerMessageWillFormatHook?(hook: (post: unknown, message: string) => string): void;
    registerRootComponent?(component: React.ComponentType): void;
    registerChannelHeaderButtonAction?(
        icon: React.ReactNode,
        action: (channel: {id: string; team_id: string; display_name: string}) => void,
        dropdownText: string,
        tooltipText: string,
    ): void;
};

const TrackerIcon = () => <i className='icon icon-checkbox-multiple-marked-outline'/>;
const DocsIcon = () => <i className='icon icon-file-text-outline'/>;
const DriveIcon = () => <i className='icon icon-folder-outline'/>;
const CalendarIcon = () => <i className='icon icon-calendar-outline'/>;
const PlannerIcon = () => <i className='icon icon-clipboard-check-outline'/>;
const InboxIcon = () => <i className='icon icon-email-outline'/>;
const ContactsIcon = () => <i className='icon icon-account-multiple-outline'/>;
const CrmIcon = () => <i className='icon icon-chart-line'/>;
const RecruitingIcon = () => <i className='icon icon-account-multiple-plus-outline'/>;
const InventoryIcon = () => <i className='icon icon-archive-outline'/>;
const OfficeIcon = () => <i className='icon icon-video-outline'/>;
const CardsIcon = () => <i className='icon icon-layers-outline'/>;
const SurveysIcon = () => <i className='icon icon-chart-bar'/>;
const RecorderIcon = () => <i className='icon icon-record-circle-outline'/>;

export class Plugin {
    initialize(registry: Registry, store?: HostStore) {
        setHostStore(store ?? null);
        registry.registerProduct?.(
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
        registry.registerProduct?.(
            '/docs', // baseURL
            <DocsIcon/>, // switcherIcon
            'Documents', // switcherText
            '/docs', // switcherLinkURL
            DocsMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/drive', // baseURL
            <DriveIcon/>, // switcherIcon
            'Drive', // switcherText
            '/drive', // switcherLinkURL
            DriveMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/calendar', // baseURL
            <CalendarIcon/>, // switcherIcon
            'Calendar', // switcherText
            '/calendar', // switcherLinkURL
            CalendarMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/planner', // baseURL
            <PlannerIcon/>, // switcherIcon
            'Planner', // switcherText
            '/planner', // switcherLinkURL
            PlannerMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/inbox', // baseURL
            <InboxIcon/>, // switcherIcon
            'Inbox', // switcherText
            '/inbox', // switcherLinkURL
            InboxMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/contacts', // baseURL
            <ContactsIcon/>, // switcherIcon
            'Contacts', // switcherText
            '/contacts', // switcherLinkURL
            ContactsMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/crm', // baseURL
            <CrmIcon/>, // switcherIcon
            'CRM', // switcherText
            '/crm', // switcherLinkURL
            CrmMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/recruiting', // baseURL
            <RecruitingIcon/>, // switcherIcon
            'Recruiting', // switcherText
            '/recruiting', // switcherLinkURL
            RecruitingMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/inventory', // baseURL
            <InventoryIcon/>, // switcherIcon
            'Inventory', // switcherText
            '/inventory', // switcherLinkURL
            InventoryMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/office', // baseURL
            <OfficeIcon/>, // switcherIcon
            'Office', // switcherText
            '/office', // switcherLinkURL
            OfficeMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/cards', // baseURL
            <CardsIcon/>, // switcherIcon
            'Cards', // switcherText
            '/cards', // switcherLinkURL
            CardsMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        registry.registerProduct?.(
            '/surveys', // baseURL
            <SurveysIcon/>, // switcherIcon
            'Surveys', // switcherText
            '/surveys', // switcherLinkURL
            SurveysMain, // mainComponent
            null, // headerCentreComponent
            null, // headerRightComponent
            true, // showTeamSidebar
            false, // showAppBar
            true, // wrapped
            undefined, // publicComponent
            true, // isTeamScoped
        );
        if (isSupported()) {
            registry.registerRootComponent?.(RecorderPanel);
            registry.registerChannelHeaderButtonAction?.(
                <RecorderIcon/>,
                (channel) => {
                    const config = (store?.getState() as HostEntities | undefined)?.entities?.general?.config;

                    // A direct or group message has no name until its people's profiles are loaded.
                    openRecorder({id: channel.id, teamId: channel.team_id, name: channel.display_name || 'this conversation'}, Number(config?.MaxFileSize));
                },
                'Record your screen',
                'Record your screen',
            );
        }
        for (const [event, handler] of Object.entries({...wsHandlers, ...docsWsHandlers, ...calendarWsHandlers, ...roomsWsHandlers, ...callsWsHandlers, ...issueWsHandlers})) {
            registry.registerWebSocketEventHandler?.(event, handler);
        }
        const currentTeamId = () => (store?.getState() as {entities?: {teams?: {currentTeamId?: string}}} | undefined)?.entities?.teams?.currentTeamId ?? '';
        const requested = new Set<string>();
        registry.registerMessageWillFormatHook?.((post, message) => {
            try {
                const entities = (store?.getState() as HostEntities | undefined)?.entities;

                // The post's own team (via its channel); DMs, GMs and unknown channels fall back to the current team.
                const channelId = (post as {channel_id?: string} | null | undefined)?.channel_id;
                const teamId = (channelId && entities?.channels?.channels?.[channelId]?.team_id) || entities?.teams?.currentTeamId;
                const teamName = teamId ? entities?.teams?.teams?.[teamId]?.name : undefined;
                if (!teamId || !teamName) {
                    return message;
                }
                const identifiers = new Set(getState().projects.filter((p) => p.team_id === teamId && !p.delete_at).map((p) => p.identifier));
                if (identifiers.size === 0) {
                    // Load the team's projects once; messages already rendered stay unlinked.
                    if (!requested.has(teamId)) {
                        requested.add(teamId);
                        listProjects(teamId).then((projects) => dispatch({type: 'projectsLoaded', projects})).catch(() => requested.delete(teamId));
                    }
                    return message;
                }
                return linkifyIssueKeys(message, identifiers, teamName);
            } catch {
                return message;
            }
        });
        registry.registerReconnectHandler?.(() => {
            reloadInboxIfLoaded();
            reloadDocsIfLoaded();
            reloadCalendarIfLoaded();
            reloadIssueDetails();
            return resync(currentTeamId(), currentTeamId);
        });
    }

    uninitialize() {}
}

declare global {
    interface Window {
        registerPlugin(id: string, plugin: Plugin): void;
    }
}

window.registerPlugin(pluginId, new Plugin());
