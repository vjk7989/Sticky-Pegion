// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import {GithubButton} from './github_dialog';

import * as client from '../client';
import type {GithubStatus} from '../types';

// Edge cases for the GitHub dialog (H13b.10, plan §3.8).

jest.mock('../client');

const mocked = client as jest.Mocked<typeof client>;

const TOKEN = 'ghp_EDGE_never_render_me';
const off = (admin: boolean): GithubStatus => ({connected: false, repo: '', can_manage: admin, last_error: ''});
const on = (admin: boolean, lastError = '', repo = 'acme/repo'): GithubStatus => ({connected: true, repo, can_manage: admin, last_error: lastError});

function openDialog() {
    fireEvent.click(screen.getByRole('button', {name: /GitHub/}));
}

function fill(repo = 'acme/repo', token = TOKEN) {
    fireEvent.change(screen.getByPlaceholderText('owner/name'), {target: {value: repo}});
    fireEvent.change(screen.getByLabelText('Token'), {target: {value: token}});
}

function expectNoToken() {
    expect(document.body.innerHTML).not.toContain(TOKEN);
    document.querySelectorAll('input').forEach((i) => {
        expect(i.value).not.toContain(TOKEN);
        expect(i.getAttribute('value') ?? '').not.toContain(TOKEN);
    });
}

function deferred<T>() {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
}

beforeEach(() => {
    jest.resetAllMocks();
});

describe('GithubButton edges', () => {
    test('no fetch on mount or on re-render with another project', () => {
        const {rerender} = render(<GithubButton projectId='p1'/>);
        rerender(<GithubButton projectId='p2'/>);
        expect(mocked.getGithubStatus).not.toHaveBeenCalled();
        expect(mocked.connectGithub).not.toHaveBeenCalled();
        expect(mocked.disconnectGithub).not.toHaveBeenCalled();
    });

    // Decided behaviour: closing unmounts the dialog, so every open fetches once.
    test('opening twice fetches twice, once per open', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(screen.queryByRole('dialog')).toBeNull();
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        expect(mocked.getGithubStatus).toHaveBeenCalledTimes(2);
        expect(mocked.getGithubStatus).toHaveBeenNthCalledWith(2, 'p1');
    });

    test('token input is cleared at submit and stays empty after success', async () => {
        mocked.getGithubStatus.mockResolvedValueOnce(off(true)).mockResolvedValueOnce(off(true));
        const conn = deferred<GithubStatus>();
        mocked.connectGithub.mockReturnValue(conn.promise);
        mocked.disconnectGithub.mockResolvedValue(undefined);
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fill();
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));

        // cleared before the server answers
        expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
        expectNoToken();

        await act(async () => conn.resolve(on(true)));
        await screen.findByRole('link', {name: 'acme/repo'});
        expectNoToken();

        // back to the form: the token was not kept in state
        fireEvent.click(screen.getByRole('button', {name: 'Disconnect'}));
        await screen.findByRole('button', {name: 'Connect'});
        expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
        expect((screen.getByPlaceholderText('owner/name') as HTMLInputElement).value).toBe('acme/repo');
        expect((screen.getByRole('button', {name: 'Connect'}) as HTMLButtonElement).disabled).toBe(true);
        expectNoToken();
    });

    test('token input is cleared after failure and the error never echoes it', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        mocked.connectGithub.mockRejectedValue(new Error('GitHub rejected the token'));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fill();
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));
        expect((await screen.findByRole('alert')).textContent).toBe('GitHub rejected the token');
        expect((screen.getByLabelText('Token') as HTMLInputElement).value).toBe('');
        expect((screen.getByRole('button', {name: 'Connect'}) as HTMLButtonElement).disabled).toBe(true);
        expectNoToken();

        // a retry with a new token sends the new one, not the old
        fill('acme/repo', 'ghp_second');
        mocked.connectGithub.mockResolvedValue(on(true));
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(mocked.connectGithub).toHaveBeenLastCalledWith('p1', 'acme/repo', 'ghp_second');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('repo is trimmed; whitespace-only repo keeps Connect disabled', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        mocked.connectGithub.mockResolvedValue(on(true));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        const btn = await screen.findByRole('button', {name: 'Connect'}) as HTMLButtonElement;
        fill('   ', TOKEN);
        expect(btn.disabled).toBe(true);
        fill('  acme/repo \t', TOKEN);
        expect(btn.disabled).toBe(false);
        fireEvent.click(btn);
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(mocked.connectGithub).toHaveBeenCalledWith('p1', 'acme/repo', TOKEN);
    });

    test('double-click Connect sends one request', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        const conn = deferred<GithubStatus>();
        mocked.connectGithub.mockReturnValue(conn.promise);
        render(<GithubButton projectId='p1'/>);
        openDialog();
        const btn = await screen.findByRole('button', {name: 'Connect'});
        fill();
        fireEvent.click(btn);
        fireEvent.click(btn);
        fireEvent.doubleClick(btn);
        expect(mocked.connectGithub).toHaveBeenCalledTimes(1);
        await act(async () => conn.resolve(on(true)));
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(mocked.connectGithub).toHaveBeenCalledTimes(1);
    });

    test('non-admin: not connected has no inputs; connected sees link and last_error but no Disconnect', async () => {
        mocked.getGithubStatus.mockResolvedValueOnce(off(false));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByText('Not connected. Ask a team admin to connect a GitHub repository.');
        expect(document.querySelectorAll('input')).toHaveLength(0);
        expect(screen.queryByRole('button', {name: 'Connect'})).toBeNull();
        expect(screen.queryByRole('button', {name: 'Disconnect'})).toBeNull();
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));

        mocked.getGithubStatus.mockResolvedValueOnce(on(false, 'unauthorized'));
        openDialog();
        await screen.findByRole('link', {name: 'acme/repo'});
        expect(screen.getByText('GitHub rejected the token. Disconnect and connect again with a new token.')).toBeTruthy();
        expect(screen.queryByRole('button', {name: 'Disconnect'})).toBeNull();
        expect(document.querySelectorAll('input')).toHaveLength(0);
    });

    test('link opens github.com in a new tab with noopener noreferrer', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(true, '', 'My-Org/repo.name_x'));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        const link = await screen.findByRole('link', {name: 'My-Org/repo.name_x'}) as HTMLAnchorElement;
        expect(link.getAttribute('href')).toBe('https://github.com/My-Org/repo.name_x');
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')?.split(' ').sort()).toEqual(['noopener', 'noreferrer']);
        expect(document.querySelectorAll('a')).toHaveLength(1);
    });

    // React normalizes the legacy key name "Esc" to "Escape", so both close.
    test('Escape closes from inside an input; other keys do not', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fill();
        fireEvent.keyDown(screen.getByLabelText('Token'), {key: 'Enter'});
        fireEvent.keyDown(screen.getByLabelText('Token'), {key: 'Tab'});
        expect(screen.getByRole('dialog')).toBeTruthy();
        fireEvent.keyDown(screen.getByLabelText('Token'), {key: 'Escape'});
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(mocked.connectGithub).not.toHaveBeenCalled();

        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fireEvent.keyDown(screen.getByPlaceholderText('owner/name'), {key: 'Esc'});
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    test.each(['rate_limited', 'UNAUTHORIZED', 'unknown', ' forbidden'])('unknown last_error %p shows nothing', async (code) => {
        mocked.getGithubStatus.mockResolvedValue(on(true, code));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('link', {name: 'acme/repo'});
        const dialog = screen.getByRole('dialog');
        expect(dialog.querySelectorAll('p')).toHaveLength(1);
        expect(dialog.textContent).not.toContain(code.trim());
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('disconnect failure shows the banner and keeps the connected view', async () => {
        mocked.getGithubStatus.mockResolvedValue(on(true));
        mocked.disconnectGithub.mockRejectedValue(new Error('internal error'));
        render(<GithubButton projectId='p1'/>);
        openDialog();
        const btn = await screen.findByRole('button', {name: 'Disconnect'}) as HTMLButtonElement;
        fireEvent.click(btn);
        expect((await screen.findByRole('alert')).textContent).toBe('internal error');
        expect(screen.getByRole('link', {name: 'acme/repo'})).toBeTruthy();
        await waitFor(() => expect((screen.getByRole('button', {name: 'Disconnect'}) as HTMLButtonElement).disabled).toBe(false));
        expect(mocked.getGithubStatus).toHaveBeenCalledTimes(1);

        // a retry clears the banner
        mocked.disconnectGithub.mockResolvedValue(undefined);
        mocked.getGithubStatus.mockResolvedValue(off(true));
        fireEvent.click(screen.getByRole('button', {name: 'Disconnect'}));
        await screen.findByRole('button', {name: 'Connect'});
        expect(screen.queryByRole('alert')).toBeNull();
    });

    test('closing while a connect is in flight does not crash or update', async () => {
        mocked.getGithubStatus.mockResolvedValue(off(true));
        const conn = deferred<GithubStatus>();
        mocked.connectGithub.mockReturnValue(conn.promise);
        const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        render(<GithubButton projectId='p1'/>);
        openDialog();
        await screen.findByRole('button', {name: 'Connect'});
        fill();
        fireEvent.click(screen.getByRole('button', {name: 'Connect'}));
        fireEvent.click(screen.getByRole('button', {name: 'Close'}));
        await act(async () => conn.reject(new Error('late')));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(errSpy).not.toHaveBeenCalled();
        errSpy.mockRestore();
    });
});
