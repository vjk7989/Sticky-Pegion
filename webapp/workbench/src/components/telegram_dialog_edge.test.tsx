// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import InboxMain from './inbox_main';
import {TelegramButton} from './telegram_dialog';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetInbox} from '../inbox_store';
import type {TelegramStatus} from '../types';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;
const {ApiError} = jest.requireActual<typeof client>('../client');

const NOT_LINKED: TelegramStatus = {enabled: true, connected: false};
const LINKED: TelegramStatus = {enabled: true, connected: true};
const DISABLED: TelegramStatus = {enabled: false, connected: false};
const URL = 'https://t.me/sp_bot?start=c0de';
const WAIT_TEXT = 'Press Start in Telegram, then Check again.';

function deferred<T>() {
    let resolve: (v: T) => void = () => undefined;
    let reject: (e: unknown) => void = () => undefined;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

const openButton = () => screen.getByRole('button', {name: /^Telegram$/});
const btn = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;

function openDialog() {
    fireEvent.click(openButton());
}

let errSpy: jest.SpyInstance;
let openSpy: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    openSpy = jest.spyOn(window, 'open').mockImplementation(() => ({} as Window));
});

afterEach(() => {
    const reactWarnings = errSpy.mock.calls.filter((c) => (/act\(|unmounted|Warning:/).test(String(c[0])));
    errSpy.mockRestore();
    openSpy.mockRestore();
    expect(reactWarnings).toEqual([]);
});

describe('no fetch before open (AC: status fetched on open only)', () => {
    test('rendering the button calls no telegram API, even after re-renders', () => {
        const {rerender} = render(<TelegramButton/>);
        rerender(<TelegramButton/>);
        expect(mocked.getTelegramStatus).not.toHaveBeenCalled();
        expect(mocked.linkTelegram).not.toHaveBeenCalled();
        expect(mocked.unlinkTelegram).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('rendering the Inbox shows the Telegram button but calls no telegram API', async () => {
        resetInbox();
        const host = {entities: {teams: {currentTeamId: 't', teams: {t: {name: 'loft'}}}, users: {profiles: {}}}};
        setHostStore({getState: () => host, subscribe: () => () => {}});
        mocked.listInbox.mockResolvedValue({items: [], unread_count: 0});
        try {
            render(<InboxMain/>);
            await waitFor(() => expect(mocked.listInbox).toHaveBeenCalled());
            expect(openButton()).toBeTruthy();
            expect(mocked.getTelegramStatus).not.toHaveBeenCalled();
            expect(mocked.linkTelegram).not.toHaveBeenCalled();
            expect(mocked.unlinkTelegram).not.toHaveBeenCalled();
        } finally {
            setHostStore(null);
        }
    });

    test('each open fetches status exactly once (no refetch loop)', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        render(<TelegramButton/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        await act(async () => {
            await new Promise((r) => setTimeout(r, 20));
        });
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(1);
    });
});

describe('states', () => {
    test('loading: only Loading... and Close, no action buttons', () => {
        mocked.getTelegramStatus.mockReturnValue(new Promise(() => undefined));
        render(<TelegramButton/>);
        openDialog();
        expect(screen.getByText('Loading...')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Disconnect'})).toBeNull();
        expect(btn('Close').disabled).toBe(false);
    });

    test('disabled: admin text, no Connect/Disconnect, even when connected is true', async () => {
        mocked.getTelegramStatus.mockResolvedValue({enabled: false, connected: true});
        render(<TelegramButton/>);
        openDialog();
        expect(await screen.findByText('Telegram is not set up. Ask your system admin.')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Disconnect'})).toBeNull();
        expect(screen.queryByText('Connected')).toBeNull();
        expect(screen.queryByText('Loading...')).toBeNull();
    });

    test('not linked: Connect only, no waiting text and no Check again before Connect', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        render(<TelegramButton/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        expect(screen.queryByText(WAIT_TEXT)).toBeNull();
        expect(screen.queryByRole('button', {name: 'Check again'})).toBeNull();
        expect(screen.queryByText('Connected')).toBeNull();
    });

    test('waiting after Connect: text, Connect and Check again; Check again still not linked keeps waiting', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect(await screen.findByText(WAIT_TEXT)).toBeTruthy();
        fireEvent.click(btn('Check again'));
        await waitFor(() => expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2));
        await waitFor(() => expect(btn('Check again').disabled).toBe(false));
        expect(screen.getByText(WAIT_TEXT)).toBeTruthy();
    });

    test('connected: Connected + Disconnect with icon-link-variant-off', async () => {
        mocked.getTelegramStatus.mockResolvedValue(LINKED);
        render(<TelegramButton/>);
        openDialog();
        expect(await screen.findByText('Connected')).toBeTruthy();
        expect(btn('Disconnect').querySelector('i.icon-link-variant-off')).not.toBeNull();
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
    });

    test('Disconnect then Connect again: waiting text is not left over from before', async () => {
        mocked.getTelegramStatus.mockResolvedValueOnce(NOT_LINKED).mockResolvedValueOnce(LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        mocked.unlinkTelegram.mockResolvedValue(undefined);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        fireEvent.click(btn('Check again'));
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        await screen.findByRole('button', {name: 'Connect'});
        expect(screen.queryByText(WAIT_TEXT)).toBeNull();
        expect(screen.queryByRole('button', {name: 'Check again'})).toBeNull();
    });
});

describe('Connect opens the link', () => {
    test('window.open is called once with the exact url, _blank and noopener', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith(URL, '_blank', 'noopener');
    });

    test('a failed link call opens no window and shows no waiting text', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockRejectedValue(new ApiError('telegram is not configured', 503));
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('telegram is not configured');
        expect(openSpy).not.toHaveBeenCalled();
        expect(screen.queryByText(WAIT_TEXT)).toBeNull();
    });

    test('popup blocked (window.open returns null): waiting state shows an Open Telegram link and no error', async () => {
        openSpy.mockImplementation(() => null);
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect(await screen.findByText(WAIT_TEXT)).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect((screen.getByRole('link', {name: 'Open Telegram'}) as HTMLAnchorElement).href).toBe(URL);
    });
});

describe('in-flight guard (double clicks call the API once)', () => {
    test('double-click on Connect in one batch calls linkTelegram once', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        const d = deferred<{url: string}>();
        mocked.linkTelegram.mockReturnValue(d.promise);
        render(<TelegramButton/>);
        openDialog();
        const connect = await screen.findByRole('button', {name: 'Connect'});
        act(() => {
            connect.click();
            connect.click();
        });
        expect(mocked.linkTelegram).toHaveBeenCalledTimes(1);
        expect(btn('Connect').disabled).toBe(true);
        await act(async () => {
            d.resolve({url: URL});
        });
        expect(openSpy).toHaveBeenCalledTimes(1);
    });

    test('double-click on Disconnect in one batch calls unlinkTelegram once', async () => {
        mocked.getTelegramStatus.mockResolvedValue(LINKED);
        const d = deferred<void>();
        mocked.unlinkTelegram.mockReturnValue(d.promise);
        render(<TelegramButton/>);
        openDialog();
        const disconnect = await screen.findByRole('button', {name: 'Disconnect'});
        act(() => {
            disconnect.click();
            disconnect.click();
        });
        expect(mocked.unlinkTelegram).toHaveBeenCalledTimes(1);
        expect(btn('Disconnect').disabled).toBe(true);
        await act(async () => {
            d.resolve();
        });
        await screen.findByRole('button', {name: 'Connect'});
    });

    test('double-click on Check again in one batch fetches once; all buttons disabled meanwhile', async () => {
        mocked.getTelegramStatus.mockResolvedValueOnce(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        const d = deferred<TelegramStatus>();
        mocked.getTelegramStatus.mockReturnValue(d.promise);
        const again = btn('Check again');
        act(() => {
            again.click();
            again.click();
        });
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2);
        expect(btn('Check again').disabled).toBe(true);
        expect(btn('Connect').disabled).toBe(true);
        expect(btn('Close').disabled).toBe(false);
        await act(async () => {
            d.resolve(LINKED);
        });
        expect(screen.getByText('Connected')).toBeTruthy();
    });

    test('Connect while Check again is in flight is ignored', async () => {
        mocked.getTelegramStatus.mockResolvedValueOnce(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        const d = deferred<TelegramStatus>();
        mocked.getTelegramStatus.mockReturnValue(d.promise);
        const again = btn('Check again');
        const connect = btn('Connect');
        act(() => {
            again.click();
            connect.click();
        });
        expect(mocked.linkTelegram).toHaveBeenCalledTimes(1);
        await act(async () => {
            d.resolve(NOT_LINKED);
        });
    });

    test('buttons re-enable after a failure', async () => {
        mocked.getTelegramStatus.mockResolvedValue(LINKED);
        mocked.unlinkTelegram.mockRejectedValue(new Error('nope'));
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        await screen.findByRole('alert');
        expect(btn('Disconnect').disabled).toBe(false);
        expect(screen.getByText('Connected')).toBeTruthy();
    });
});

describe('close during an in-flight request', () => {
    test('close while status loads, old request resolves, reopen shows a fresh Loading and the new result', async () => {
        const first = deferred<TelegramStatus>();
        const second = deferred<TelegramStatus>();
        mocked.getTelegramStatus.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(btn('Close'));
        expect(screen.queryByRole('dialog')).toBeNull();
        await act(async () => {
            first.resolve(LINKED);
        });
        expect(screen.queryByRole('dialog')).toBeNull();
        openDialog();
        expect(screen.getByText('Loading...')).toBeTruthy();
        expect(screen.queryByText('Connected')).toBeNull();
        await act(async () => {
            second.resolve(DISABLED);
        });
        expect(screen.getByText('Telegram is not set up. Ask your system admin.')).toBeTruthy();
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2);
    });

    test('close while status loads, old request rejects, reopen shows no stale error', async () => {
        const first = deferred<TelegramStatus>();
        mocked.getTelegramStatus.mockReturnValueOnce(first.promise).mockResolvedValueOnce(NOT_LINKED);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(btn('Close'));
        await act(async () => {
            first.reject(new Error('stale failure'));
        });
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('close while Disconnect is in flight, then reopen: new dialog is not stuck disabled', async () => {
        mocked.getTelegramStatus.mockResolvedValue(LINKED);
        const d = deferred<void>();
        mocked.unlinkTelegram.mockReturnValue(d.promise);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        fireEvent.click(btn('Close'));
        await act(async () => {
            d.resolve();
        });
        openDialog();
        const disconnect = await screen.findByRole('button', {name: 'Disconnect'});
        expect((disconnect as HTMLButtonElement).disabled).toBe(false);
    });

    test('close while Connect is in flight: the link is not opened when it resolves', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        const d = deferred<{url: string}>();
        mocked.linkTelegram.mockReturnValue(d.promise);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        fireEvent.click(btn('Close'));
        await act(async () => {
            d.resolve({url: URL});
        });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(openSpy).not.toHaveBeenCalled();
    });
});

describe('errors', () => {
    test('an error then a successful retry clears the error', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockRejectedValueOnce(new ApiError('telegram is not configured', 503)).mockResolvedValueOnce({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('telegram is not configured');
        fireEvent.click(btn('Connect'));
        await screen.findByText(WAIT_TEXT);
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('the error clears as soon as the retry starts', async () => {
        mocked.getTelegramStatus.mockResolvedValue(LINKED);
        const d = deferred<void>();
        mocked.unlinkTelegram.mockRejectedValueOnce(new Error('first')).mockReturnValueOnce(d.promise);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        await screen.findByRole('alert');
        fireEvent.click(btn('Disconnect'));
        expect(screen.queryByRole('alert')).toBeNull();
        await act(async () => {
            d.resolve();
        });
    });

    test('failed first status fetch shows the error and Close only; reopening refetches', async () => {
        mocked.getTelegramStatus.mockRejectedValueOnce(new ApiError('unauthorized', 401)).mockResolvedValueOnce(LINKED);
        render(<TelegramButton/>);
        openDialog();
        expect((await screen.findByRole('alert')).textContent).toBe('unauthorized');
        expect(screen.queryByText('Loading...')).toBeNull();
        const dialog = screen.getByRole('dialog');
        const buttons = Array.from(dialog.querySelectorAll('button'));
        expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Close']);
        fireEvent.click(btn('Close'));
        openDialog();
        expect(await screen.findByText('Connected')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2);
    });

    test('a failed Check again keeps the previous state and shows the error', async () => {
        mocked.getTelegramStatus.mockResolvedValueOnce(NOT_LINKED).mockRejectedValueOnce(new Error('offline'));
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        fireEvent.click(btn('Check again'));
        expect((await screen.findByRole('alert')).textContent).toBe('offline');
        expect(screen.getByText(WAIT_TEXT)).toBeTruthy();
        expect(btn('Check again').disabled).toBe(false);
    });

    test.each([
        ['an Error with an empty message', new Error('')],
        ['a non-Error string', 'plain string'],
        ['undefined', undefined],
    ])('rejection with %s shows the generic message', async (_label, reason) => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockRejectedValue(reason);
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    });
});

describe('closing and accessibility', () => {
    test('Escape closes the dialog; other keys do not', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        render(<TelegramButton/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.keyDown(btn('Connect'), {key: 'Enter'});
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'a'});
        expect(screen.getByRole('dialog')).toBeTruthy();
        fireEvent.keyDown(btn('Connect'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('Escape works while loading', () => {
        mocked.getTelegramStatus.mockReturnValue(new Promise(() => undefined));
        render(<TelegramButton/>);
        openDialog();
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('dialog is modal, labelled Telegram, and Close gets focus on open', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        render(<TelegramButton/>);
        openDialog();
        const dialog = screen.getByRole('dialog', {name: 'Telegram'});
        expect(dialog.getAttribute('aria-modal')).toBe('true');
        expect(document.activeElement).toBe(btn('Close'));
        await screen.findByRole('button', {name: 'Connect'});
    });

    test('every button is a real type=button and focusable', async () => {
        mocked.getTelegramStatus.mockResolvedValue(NOT_LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        render(<TelegramButton/>);
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        for (const b of screen.getAllByRole('button') as HTMLButtonElement[]) {
            expect(b.tagName).toBe('BUTTON');
            expect(b.getAttribute('type')).toBe('button');
            expect(b.tabIndex).toBe(0);
            b.focus();
            expect(document.activeElement).toBe(b);
        }
    });

    test('opener button uses icon-send-outline and reopening after close works', async () => {
        mocked.getTelegramStatus.mockResolvedValue(DISABLED);
        render(<TelegramButton/>);
        expect(openButton().querySelector('i.icon-send-outline')).not.toBeNull();
        openDialog();
        await screen.findByText('Telegram is not set up. Ask your system admin.');
        fireEvent.click(btn('Close'));
        openDialog();
        await screen.findByText('Telegram is not set up. Ask your system admin.');
        expect(mocked.getTelegramStatus).toHaveBeenCalledTimes(2);
    });
});

describe('guard ACs', () => {
    const src = fs.readFileSync(path.join(__dirname, 'telegram_dialog.tsx'), 'utf8');

    test('only icons send-outline, link-variant-off and close', () => {
        const icons = Array.from(src.matchAll(/icon-[a-z0-9-]+/g)).map((m) => m[0]);
        expect(new Set(icons)).toEqual(new Set(['icon-send-outline', 'icon-link-variant-off', 'icon-close']));
    });

    test('rendered icons across every state stay within the allowed set', async () => {
        const allowed = new Set(['icon', 'icon-send-outline', 'icon-link-variant-off', 'icon-close']);
        mocked.getTelegramStatus.mockResolvedValueOnce(NOT_LINKED).mockResolvedValueOnce(LINKED);
        mocked.linkTelegram.mockResolvedValue({url: URL});
        const {container} = render(<TelegramButton/>);
        const seen = new Set<string>();
        const collect = () => container.querySelectorAll('i').forEach((i) => i.classList.forEach((c) => seen.add(c)));
        openDialog();
        fireEvent.click(await screen.findByRole('button', {name: 'Connect'}));
        await screen.findByText(WAIT_TEXT);
        collect();
        fireEvent.click(btn('Check again'));
        await screen.findByText('Connected');
        collect();
        expect(Array.from(seen).filter((c) => !allowed.has(c))).toEqual([]);
        expect(seen.has('icon-link-variant-off')).toBe(true);
    });

    test('no sp.errorText and no toLocale*String', () => {
        expect(src).not.toMatch(/sp\.errorText/);
        expect(src).not.toMatch(/toLocale\w*String/);
    });
});
