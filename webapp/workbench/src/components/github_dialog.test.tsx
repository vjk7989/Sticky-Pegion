// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {GithubButton} from './github_dialog';

import * as client from '../client';
import type {GithubStatus} from '../types';

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

const off = (admin: boolean): GithubStatus => ({connected: false, repo: '', can_manage: admin, last_error: ''});
const on = (admin: boolean, lastError = ''): GithubStatus => ({connected: true, repo: 'acme/repo', can_manage: admin, last_error: lastError});

async function open() {
    render(<GithubButton projectId='p1'/>);
    fireEvent.click(screen.getByRole('button', {name: /GitHub/}));
}

function fillForm(repo = 'acme/repo', token = 'ghp_secret') {
    fireEvent.change(screen.getByPlaceholderText('owner/name'), {target: {value: repo}});
    fireEvent.change(screen.getByLabelText('Token'), {target: {value: token}});
}

beforeEach(() => {
    jest.resetAllMocks();
});

describe('GithubButton', () => {
    test('fetches nothing until opened, then once', async () => {
        render(<GithubButton projectId='p1'/>);
        expect(mocked.getGithubStatus).not.toHaveBeenCalled();
        expect(screen.queryByRole('dialog')).toBeNull();
        mocked.getGithubStatus.mockResolvedValue(off(true));
        fireEvent.click(screen.getByRole('button', {name: /GitHub/}));
        await screen.findByRole('button', {name: 'Connect'});
        expect(mocked.getGithubStatus).toHaveBeenCalledTimes(1);
        expect(mocked.getGithubStatus).toHaveBeenCalledWith('p1');
    });

    test('shows loading while the status is fetched', async () => {
        mocked.getGithubStatus.mockReturnValue(new Promise(() => undefined));
        await open();
        expect(screen.getByText('Loading...')).toBeTruthy();
    });

    test('admin not connected sees the form, help text and a disabled Connect', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        await open();
        const connect = await screen.findByRole('button', {name: 'Connect'}) as HTMLButtonElement;
        expect(connect.disabled).toBe(true);
        const token = screen.getByLabelText('Token') as HTMLInputElement;
        expect(token.type).toBe('password');
        expect(token.autocomplete).toBe('off');
        expect(screen.getByText('Fine-grained token with Issues and Webhooks read and write on this repository. Existing issues are not imported. Deletes are not synced.')).toBeTruthy();
        fillForm();
        expect(connect.disabled).toBe(false);
        fillForm('acme/repo', '');
        expect(connect.disabled).toBe(true);
    });

    test('member not connected sees the ask-an-admin text and no form', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(false));
        await open();
        expect(await screen.findByText('Not connected. Ask a team admin to connect a GitHub repository.')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
        expect(screen.queryByLabelText('Token')).toBeNull();
    });

    test('connected shows the repo link with target and rel', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(true));
        await open();
        const link = await screen.findByRole('link', {name: 'acme/repo'}) as HTMLAnchorElement;
        expect(link.href).toBe('https://github.com/acme/repo');
        expect(link.target).toBe('_blank');
        expect(link.rel).toBe('noopener noreferrer');
        expect(screen.getByText(/Synced with/)).toBeTruthy();
    });

    test.each([
        ['unauthorized', 'GitHub rejected the token. Disconnect and connect again with a new token.'],
        ['forbidden', 'The token lacks Issues or Webhooks permission on this repository.'],
        ['not_found', 'The repository is gone or the token lost access to it.'],
    ])('last_error %s shows its message', async (code, text) => {
        mocked.getGithubStatus.mockResolvedValue(on(true, code));
        await open();
        expect(await screen.findByText(text)).toBeTruthy();
    });

    test('no last_error shows no message', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(true));
        await open();
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(screen.queryByText(/token/i)).toBeNull();
    });

    test('non-admin connected sees no Disconnect', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(false));
        await open();
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(screen.queryByRole('button', {name: 'Disconnect'})).toBeNull();
    });

    test('Connect sends repo and token, shows connected, token never rendered', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        mocked.connectGithub.mockResolvedValue(on(true));
        await open();
        await screen.findByRole('button', {name: 'Connect'});
        fillForm();
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));
        expect(await screen.findByRole('link', {name: 'acme/repo'})).toBeTruthy();
        expect(mocked.connectGithub).toHaveBeenCalledWith('p1', 'acme/repo', 'ghp_secret');
        expect(document.body.innerHTML).not.toContain('ghp_secret');
    });

    test('token input is empty after a failed submit and the banner shows', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        mocked.connectGithub.mockRejectedValue(new Error('bad token'));
        await open();
        await screen.findByRole('button', {name: 'Connect'});
        fillForm();
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('bad token');
        expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
        expect((screen.getByPlaceholderText('owner/name') as HTMLInputElement).value).toBe('acme/repo');
        expect(document.body.innerHTML).not.toContain('ghp_secret');
    });

    test('Disconnect calls disconnectGithub then refreshes', async () => {
        mocked.getGithubStatus.mockResolvedValueOnce(on(true)).mockResolvedValueOnce(off(true));
        mocked.disconnectGithub.mockResolvedValue(undefined);
        await open();
        fireEvent.click(await screen.findByRole('button', {name: 'Disconnect'}));
        expect(await screen.findByRole('button', {name: 'Connect'})).toBeTruthy();
        expect(mocked.disconnectGithub).toHaveBeenCalledWith('p1');
        expect(mocked.getGithubStatus).toHaveBeenCalledTimes(2);
    });

    test('Disconnect is disabled while in flight', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(true));
        mocked.disconnectGithub.mockReturnValue(new Promise(() => undefined));
        await open();
        const btn = await screen.findByRole('button', {name: 'Disconnect'}) as HTMLButtonElement;
        fireEvent.click(btn);
        await waitFor(() => expect(btn.disabled).toBe(true));
        fireEvent.click(btn);
        expect(mocked.disconnectGithub).toHaveBeenCalledTimes(1);
    });

    test('Close button closes the dialog', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        await open();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('Escape closes the dialog', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        await open();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test('a status fetch failure shows the banner', async () => {
        mocked.getGithubStatus.mockRejectedValue(new Error('boom'));
        await open();
        expect((await screen.findByRole('alert')).textContent).toBe('boom');
    });
});
