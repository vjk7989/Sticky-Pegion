// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import React from 'react';

import type {AdminConfig, ClientLicense} from '@mattermost/types/config';

import PushSettings from 'components/admin_console/push_settings';

import {renderWithContext, screen, userEvent, waitFor} from 'tests/react_testing_utils';
import * as Constants from 'utils/constants';

// P4.1.3: the push server dropdown offers only Off and Custom; no MHPNS/MTPNS.

const CHANNELS_SRC = path.resolve(__dirname, '..', '..');

const MHPNS_URLS = [
    'https://push.mattermost.com',
    'https://hpns-de.mattermost.com',
    'https://global.push.mattermost.com',
];
const MTPNS_URL = 'https://push-test.mattermost.com';

const LICENSES: Array<[string, ClientLicense]> = [
    ['unlicensed', {IsLicensed: 'false'}],
    ['licensed, MHPNS true', {IsLicensed: 'true', MHPNS: 'true'}],
    ['licensed, MHPNS false', {IsLicensed: 'true', MHPNS: 'false'}],
    ['cloud', {IsLicensed: 'true', Cloud: 'true', MHPNS: 'true'}],
];

function makeConfig(send: boolean, server: string, serverType?: string): AdminConfig {
    return {
        EmailSettings: {
            SendPushNotifications: send,
            PushNotificationServer: server,
            ...(serverType === undefined ? {} : {PushNotificationServerType: serverType}),
        },
        TeamSettings: {
            MaxNotificationsPerChannel: 1000,
        },
    } as unknown as AdminConfig;
}

function renderPush(config: AdminConfig, extra: Record<string, unknown> = {}) {
    const patchConfig = jest.fn((c: AdminConfig) => Promise.resolve({data: c, error: undefined}));
    const props = {
        config,
        license: {IsLicensed: 'false'} as ClientLicense,
        patchConfig,
        ...extra,
    };
    renderWithContext(<PushSettings {...(props as unknown as React.ComponentProps<typeof PushSettings>)}/>);
    return patchConfig;
}

function dropdown() {
    return screen.getByRole('combobox', {name: /Enable Push Notifications:/}) as HTMLSelectElement;
}

function urlInput() {
    return screen.getByRole('textbox', {name: /Push Notification Server:/}) as HTMLInputElement;
}

function optionValues() {
    return Array.from(dropdown().options).map((o) => o.value);
}

describe('components/admin_console/push_settings', () => {
    describe('dropdown offers only Off and Custom for any licence', () => {
        test.each(LICENSES)('%s', (_name, license) => {
            renderPush(makeConfig(true, 'https://push.example.com'), {license});

            expect(optionValues()).toEqual(['off', 'custom']);
            expect(screen.getByRole('option', {name: 'Do not send push notifications'})).toBeInTheDocument();
            expect(screen.getByRole('option', {name: 'Manually enter Push Notification Service location'})).toBeInTheDocument();
        });

        test('license prop absent entirely still offers only Off and Custom', () => {
            renderPush(makeConfig(true, ''), {license: undefined});
            expect(optionValues()).toEqual(['off', 'custom']);
        });
    });

    describe('stored Mattermost-hosted URLs show as Custom with the exact URL', () => {
        test.each([...MHPNS_URLS, MTPNS_URL])('%s', (url) => {
            renderPush(makeConfig(true, url));

            expect(dropdown().value).toBe('custom');
            expect(urlInput().value).toBe(url);
            expect(urlInput()).toBeEnabled();
        });

        test.each([
            ['mhpns', MHPNS_URLS[0]],
            ['mtpns', MTPNS_URL],
            ['custom', 'https://push.example.com'],
            ['off', 'https://push.example.com'],
            ['', 'https://push.example.com'],
        ])('legacy PushNotificationServerType=%p with SendPushNotifications=true shows Custom', (serverType, url) => {
            renderPush(makeConfig(true, url, serverType));

            expect(dropdown().value).toBe('custom');
            expect(urlInput().value).toBe(url);
        });

        test('saving a stored MHPNS URL unchanged keeps the exact URL', async () => {
            const patchConfig = renderPush(makeConfig(true, MHPNS_URLS[1]));

            // Make the form dirty without changing the push fields.
            const max = screen.getByRole('spinbutton');
            await userEvent.clear(max);
            await userEvent.type(max, '500');
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            const sent = patchConfig.mock.calls[0][0];
            expect(sent.EmailSettings.SendPushNotifications).toBe(true);
            expect(sent.EmailSettings.PushNotificationServer).toBe(MHPNS_URLS[1]);
        });
    });

    describe('Off state and save', () => {
        test('SendPushNotifications=false shows Off and disables the URL field', () => {
            renderPush(makeConfig(false, 'https://push.example.com'));

            expect(dropdown().value).toBe('off');
            expect(urlInput()).toBeDisabled();
            expect(urlInput().value).toBe('https://push.example.com');
        });

        test.each([
            ['mhpns'],
            ['mtpns'],
            ['custom'],
        ])('SendPushNotifications=false with legacy type %p still shows Off', (serverType) => {
            renderPush(makeConfig(false, MHPNS_URLS[0], serverType));
            expect(dropdown().value).toBe('off');
        });

        test('choosing Off then saving sends SendPushNotifications: false', async () => {
            const patchConfig = renderPush(makeConfig(true, 'https://push.example.com'));

            await userEvent.selectOptions(dropdown(), 'off');
            expect(urlInput()).toBeDisabled();
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            expect(patchConfig.mock.calls[0][0].EmailSettings.SendPushNotifications).toBe(false);
        });

        test('choosing Custom from Off and saving keeps the stored URL', async () => {
            const patchConfig = renderPush(makeConfig(false, MTPNS_URL));

            await userEvent.selectOptions(dropdown(), 'custom');
            expect(urlInput()).toBeEnabled();
            expect(urlInput().value).toBe(MTPNS_URL);
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            const sent = patchConfig.mock.calls[0][0];
            expect(sent.EmailSettings.SendPushNotifications).toBe(true);
            expect(sent.EmailSettings.PushNotificationServer).toBe(MTPNS_URL);
        });

        test('Custom with a typed URL saves the trimmed URL', async () => {
            const patchConfig = renderPush(makeConfig(true, ''));

            await userEvent.type(urlInput(), '  https://push.example.com  ');
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            const sent = patchConfig.mock.calls[0][0];
            expect(sent.EmailSettings.SendPushNotifications).toBe(true);
            expect(sent.EmailSettings.PushNotificationServer).toBe('https://push.example.com');
        });

        test('Custom with an empty URL still saves Custom with an empty URL', async () => {
            const patchConfig = renderPush(makeConfig(false, ''));

            await userEvent.selectOptions(dropdown(), 'custom');
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            const sent = patchConfig.mock.calls[0][0];
            expect(sent.EmailSettings.SendPushNotifications).toBe(true);
            expect(sent.EmailSettings.PushNotificationServer).toBe('');
        });

        test('Save is disabled until something changes', () => {
            const patchConfig = renderPush(makeConfig(true, MHPNS_URLS[0]));
            expect(screen.getByRole('button', {name: 'Save'})).toBeDisabled();
            expect(patchConfig).not.toHaveBeenCalled();
        });

        test('save error is shown and the selection is kept', async () => {
            const patchConfig = jest.fn(() => Promise.resolve({data: undefined, error: {message: 'patch failed', server_error_id: 'x'}}));
            renderPush(makeConfig(true, 'https://push.example.com'), {patchConfig});

            await userEvent.selectOptions(dropdown(), 'off');
            await userEvent.click(screen.getByRole('button', {name: 'Save'}));

            await waitFor(() => expect(patchConfig).toHaveBeenCalledTimes(1));
            expect(await screen.findByText('patch failed')).toBeInTheDocument();
            expect(dropdown().value).toBe('off');
        });

        test('isDisabled disables the dropdown and the URL field', () => {
            renderPush(makeConfig(true, 'https://push.example.com'), {isDisabled: true});
            expect(dropdown()).toBeDisabled();
            expect(urlInput()).toBeDisabled();
        });

        test('SendPushNotifications set by env disables the dropdown', () => {
            renderPush(makeConfig(true, 'https://push.example.com'), {
                environmentConfig: {EmailSettings: {SendPushNotifications: true}},
            });
            expect(dropdown()).toBeDisabled();
        });
    });

    describe('no MHPNS terms checkbox and no location dropdown', () => {
        test.each(LICENSES)('%s, Custom selected', (_name, license) => {
            renderPush(makeConfig(true, MHPNS_URLS[2], 'mhpns'), {license});

            expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
            expect(screen.getAllByRole('combobox')).toHaveLength(1);
            expect(screen.queryByText(/Terms of Service|Privacy Policy|location:/i)).not.toBeInTheDocument();
        });

        test('after switching Off then Custom no checkbox or second dropdown appears', async () => {
            renderPush(makeConfig(true, MHPNS_URLS[0]), {license: {IsLicensed: 'true', MHPNS: 'true'}});

            await userEvent.selectOptions(dropdown(), 'off');
            expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
            await userEvent.selectOptions(dropdown(), 'custom');
            expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
            expect(screen.getAllByRole('combobox')).toHaveLength(1);
        });

        test('no rendered text names Mattermost-hosted push hosts', () => {
            renderPush(makeConfig(true, 'https://push.example.com'), {license: {IsLicensed: 'true', MHPNS: 'true'}});
            expect(document.body.textContent).not.toMatch(/push\.mattermost\.com|hpns-|push-test/);
        });
    });

    test('URL placeholder is https://push.example.com', () => {
        renderPush(makeConfig(true, ''));
        expect(urlInput()).toHaveAttribute('placeholder', 'https://push.example.com');
        expect(screen.getByPlaceholderText('https://push.example.com')).toBe(urlInput());
    });

    describe('accessibility', () => {
        test('dropdown has an accessible label and is keyboard-reachable', async () => {
            renderPush(makeConfig(true, ''));

            const select = dropdown();
            expect(select.tabIndex).not.toBe(-1);
            expect(select).toBeEnabled();

            let reached = false;
            for (let i = 0; i < 10 && !reached; i++) {
                // eslint-disable-next-line no-await-in-loop
                await userEvent.tab();
                reached = document.activeElement === select;
            }
            expect(reached).toBe(true);
        });
    });

    describe('en.json', () => {
        const en = JSON.parse(fs.readFileSync(path.join(CHANNELS_SRC, 'i18n', 'en.json'), 'utf8')) as Record<string, {defaultMessage?: string} | string>;
        const ids = Object.keys(en);

        test('has no MHPNS/MTPNS/agreeHPNS/pushServerLocation ids', () => {
            const banned = ids.filter((id) => (
                id.startsWith('admin.email.mhpns') ||
                (/mtpns/i).test(id) ||
                id.includes('agreeHPNS') ||
                id.includes('pushServerLocation')
            ));
            expect(banned).toEqual([]);
        });

        test('pushServerEx is https://push.example.com', () => {
            const entry = en['admin.email.pushServerEx'];
            const value = typeof entry === 'string' ? entry : entry?.defaultMessage;
            expect(value).toBe('https://push.example.com');
        });

        test('ids the component uses still exist', () => {
            for (const id of ['admin.email.pushOff', 'admin.email.selfPush', 'admin.email.pushTitle', 'admin.email.pushServerTitle', 'admin.email.pushOffHelp', 'admin.email.easHelp']) {
                expect(ids).toContain(id);
            }
        });
    });

    describe('utils/constants', () => {
        test('exports no push/hpns host values', () => {
            const values: string[] = [];
            const visit = (v: unknown, depth: number) => {
                if (depth > 3 || v === null || v === undefined) {
                    return;
                }
                if (typeof v === 'string') {
                    values.push(v);
                } else if (typeof v === 'object') {
                    for (const child of Object.values(v as Record<string, unknown>)) {
                        visit(child, depth + 1);
                    }
                }
            };
            visit(Constants, 0);
            expect(values.filter((v) => (/push(-test)?\.mattermost\.com|hpns-/).test(v))).toEqual([]);
        });

        test('source has no push/hpns hosts or MHPNS/MTPNS keys', () => {
            const text = fs.readFileSync(path.join(CHANNELS_SRC, 'utils', 'constants.tsx'), 'utf8');
            expect(text).not.toMatch(/push(-test)?\.mattermost\.com|hpns-|MHPNS_|MTPNS/);
        });
    });
});
