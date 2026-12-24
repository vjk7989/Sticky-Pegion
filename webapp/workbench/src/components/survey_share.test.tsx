// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import React from 'react';

import SurveyShare from './survey_share';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import type {HostChannel} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), listMyChannels: jest.fn(), createPost: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;

const channel = (id: string, extra: Partial<HostChannel> = {}): HostChannel => ({id, team_id: 't', type: 'O', name: id, display_name: id, delete_at: 0, ...extra});
const host = {entities: {teams: {teams: {t: {name: 'loft'}}}}};

beforeEach(() => {
    jest.resetAllMocks();
    setHostStore({getState: () => host, subscribe: () => () => {}});
    mocked.listMyChannels.mockResolvedValue([channel('zeta', {type: 'P'}), channel('dm', {type: 'D'}), channel('gm', {type: 'G'}), channel('old', {delete_at: 5}), channel('alpha'), channel('elsewhere', {team_id: 'x'})]);
});
afterEach(() => setHostStore(null));

function show(title: string) {
    const onClose = jest.fn();
    render(
        <SurveyShare
            survey={{id: 's1', team_id: 't', title}}
            justPublished={true}
            onClose={onClose}
        />,
    );
    return onClose;
}

test('lists live channels of the team, keeps the dialog after a failed post and sends one post per click', async () => {
    mocked.createPost.mockRejectedValueOnce(new client.ApiError('Forbidden', 403)).mockResolvedValue(undefined);
    const onClose = show('@channel lunch?');
    screen.getByText('Survey published. The team is being notified.');
    await screen.findByRole('option', {name: 'alpha'});
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a channel', 'alpha', 'zeta']);
    const send = screen.getByRole('button', {name: 'Send to channel'}) as HTMLButtonElement;
    expect(send.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Channel'), {target: {value: 'alpha'}});
    fireEvent.click(send);
    fireEvent.click(send);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You cannot post in that channel.'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(send);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mocked.createPost.mock.calls).toEqual(Array(2).fill(['alpha', `New survey: \`@channel lunch?\`\n${window.location.origin}/loft/surveys?survey=s1`]));
});

test.each([
    ['**all** @here', '`**all** @here`'],
    ['run `@all` now', '``run `@all` now``'],
    ['`@all`', '`` `@all` ``'],
    ['a\n\n@all', '`a @all`'],
])('the title %j stays inside one code span', async (title, span) => {
    show(title);
    await screen.findByRole('option', {name: 'alpha'});
    expect(screen.getByRole('dialog').textContent).toContain(`New survey: ${span}\n`);
});
