// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import DocsMain from './docs_main';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import {resetDocs} from '../docs_store';
import type {DocMeta} from '../types';

// Stand-ins that count their mounts, so a remount is visible.
jest.mock('./doc_control', () => {
    const R = require('react');
    let mounts = 0;
    return {
        DocControl: ({docId, teamId, userId}: {docId: string; teamId: string; userId: string}) => {
            const [instance] = R.useState(() => ++mounts);
            return R.createElement('div', {'data-testid': 'control', 'data-doc': docId, 'data-team': teamId, 'data-user': userId, 'data-instance': instance});
        },
    };
});
jest.mock('./doc_editor', () => {
    const R = require('react');
    return {
        __esModule: true,
        default: ({docId}: {docId: string}) => R.createElement('div', {'data-testid': 'editor', 'data-doc': docId}),
    };
});
jest.mock('../client', () => ({
    ...jest.requireActual('../client'),
    listTeamDocs: jest.fn(),
}));
const mocked = client as jest.Mocked<typeof client>;

const doc = (id: string): DocMeta => ({id, teamspace_id: 'ts1', team_id: 't', parent_id: '', title: `Title ${id}`, is_template: false, sort_order: 0, version: 1, created_by: 'u', updated_by: 'u', create_at: 1, update_at: 1});

const TEAMS = {t: {name: 'pigeon-loft'}}; // a stable reference, as the host store gives

async function mount(search: string) {
    window.history.pushState({}, '', `/pigeon-loft/docs${search}`);
    mocked.listTeamDocs.mockResolvedValue({teamspaces: [{id: 'ts1', team_id: 't', name: 'General', description: '', created_by: 'u', create_at: 1, update_at: 1}], docs: [doc('d1'), doc('d2')], starred: []});
    render(<DocsMain/>);
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
}

beforeEach(() => {
    resetDocs();
    localStorage.clear();
    setHostStore({
        getState: () => ({entities: {teams: {currentTeamId: 't', teams: TEAMS}, users: {currentUserId: 'me'}}}),
        subscribe: () => () => {},
    });
});
afterEach(() => {
    setHostStore(null);
    window.history.pushState({}, '', '/');
});

test('no release bar without a selected doc', async () => {
    await mount('');
    expect(screen.queryByTestId('control')).toBeNull();
});

test('the release bar sits above the editor and remounts per doc', async () => {
    await mount('?doc=d1');
    const first = screen.getByTestId('control');
    expect(first.getAttribute('data-doc')).toBe('d1');
    expect(first.getAttribute('data-team')).toBe('t');
    expect(first.getAttribute('data-user')).toBe('me');
    expect(first.compareDocumentPosition(screen.getByTestId('editor')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const instance = first.getAttribute('data-instance');

    fireEvent.click(screen.getByText('Title d2'));
    const second = screen.getByTestId('control');
    expect(second.getAttribute('data-doc')).toBe('d2');
    expect(second.getAttribute('data-instance')).not.toBe(instance);
});
