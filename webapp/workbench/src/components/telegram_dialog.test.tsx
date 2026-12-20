// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {TelegramButton} from './telegram_dialog';

import * as client from '../client';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

async function open() {
    render(<TelegramButton/>);
    fireEvent.click(screen.getByRole('button', {name: /Telegram/}));
}

beforeEach(() => {
    jest.resetAllMocks();
});

describe('TelegramButton', () => {
    test('fetches nothing until opened', async () => {
        render(<TelegramButton/>);
        expect(mocked.getTelegramStatus).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: false});
        fireEvent.click(screen.getByRole('button', {name: /Telegram/}));
        await screen.findByRole('button', {name: 'Connect'});
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(1);
    });

    test('shows loading while the status is fetched', async () => {
        mocked.getTelegramStatus.mockReturnValue(new Promise(() => undefined));
        await open();
        expect(screen.getByText('Loading...')).toBeTruthy();
    });

    test('disabled state', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: false, connected: false});
        await open();
        expect(await screen.findByText('Telegram is not set up. Ask your system admin.')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
    });

    test('linked state shows Connected and Disconnect', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: true});
        await open();
        expect(await screen.findByText('Connected')).toBeTruthy();
        expect(screen.getByRole('button', {name: 'Disconnect'})).toBeTruthy();
    });

    test('Connect links, opens the URL with noopener, then Check again re-fetches', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: false});
        mocked.linkTelegram.mockResolvedValue({url: 'https://t.me/bot?start=abc'});
        const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
        await open();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect(await screen.findByText('Press Start in Telegram, then Check again.')).toBeTruthy();
        expect(mocked.linkTelegram).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith('https://t.me/bot?start=abc', '_blank', 'noopener');
        const link = screen.getByRole('link', {name: 'Open Telegram'}) as HTMLAnchorElement;
        expect(link.href).toBe('https://t.me/bot?start=abc');
        expect(link.target).toBe('_blank');
        expect(link.rel).toContain('noopener');

        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: true});
        fireEvent.click(screen.getByRole('button', {name: 'Check again'}));
        expect(await screen.findByText('Connected')).toBeTruthy();
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2);
        openSpy.mockRestore();
    });

    test('Disconnect unlinks then shows the not-linked state', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: true});
        mocked.unlinkTelegram.mockResolvedValue(undefined);
        await open();
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        expect(await screen.findByRole('button', {name: 'Connect'})).toBeTruthy();
        expect(mocked.unlinkTelegram).toHaveBeenCalledTimes(1);
    });

    test('an error shows the message in an alert', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: false});
        mocked.linkTelegram.mockRejectedValue(new Error('boom'));
        await open();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('boom');
        expect((screen.getByRole('button', {name: 'Connect'}) as HTMLButtonElement).disabled).toBe(false);
    });

    test('buttons are disabled while a request is in flight', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: true});
        let release: () => void = () => undefined;
        mocked.unlinkTelegram.mockReturnValue(new Promise<void>((r) => {
            release = r;
        }));
        await open();
        const btn = await screen.findByRole('button', {name: 'Disconnect'});
        fireEvent.click(btn);
        await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(true));
        fireEvent.click(btn);
        expect(mocked.unlinkTelegram).toHaveBeenCalledTimes(1);
        release();
        await screen.findByRole('button', {name: 'Connect'});
    });

    test('Close button closes the dialog', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: true, connected: false});
        await open();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});
