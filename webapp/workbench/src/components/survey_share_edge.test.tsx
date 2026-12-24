// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import SurveyShare from './survey_share';
import {setHostStore} from './tracker_main';

import * as client from '../client';
import type {HostChannel} from '../types';

jest.mock('../client', () => ({...jest.requireActual('../client'), listMyChannels: jest.fn(), createPost: jest.fn()}));
const mocked = client as jest.Mocked<typeof client>;
const {ApiError} = client;

const deferred = <T, >() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return {promise, resolve, reject};
};

const channel = (id: string, over: Partial<HostChannel> = {}): HostChannel => ({id, team_id: 't', type: 'O', name: id, display_name: id, delete_at: 0, ...over});

let teams: Record<string, {name?: string}>;
const hostListeners = new Set<() => void>();
const setTeams = (next: typeof teams) => act(async () => {
    teams = next;
    hostListeners.forEach((l) => l());
});

const show = async (over: {id?: string; team_id?: string; title?: string} = {}, justPublished = true) => {
    const onClose = jest.fn();
    const view = render(
        <SurveyShare
            survey={{id: 's1', team_id: 't', title: 'Lunch', ...over}}
            justPublished={justPublished}
            onClose={onClose}
        />,
    );
    await act(async () => {});
    return {onClose, ...view};
};
const button = (name: string) => screen.getByRole('button', {name}) as HTMLButtonElement;
const click = (name: string) => act(async () => {
    fireEvent.click(button(name));
});
const pick = (id: string) => fireEvent.change(screen.getByLabelText('Channel'), {target: {value: id}});
const select = () => screen.getByLabelText('Channel') as HTMLSelectElement;
const options = () => screen.getAllByRole('option').map((o) => o.textContent);
const alerts = () => screen.queryAllByRole('alert').map((a) => a.textContent);
const escape = () => fireEvent.keyDown(screen.getByRole('dialog'), {key: 'Escape'});
const settle = (fn: () => void) => act(async () => fn());

const ORIGIN = window.location.origin;
const host = window as Window & {basename?: string};

let consoleError: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    delete host.basename;
    teams = {t: {name: 'loft'}};
    hostListeners.clear();
    mocked.listMyChannels.mockResolvedValue([channel('town')]);
    mocked.createPost.mockResolvedValue(undefined);
    const states = new WeakMap<object, unknown>();
    setHostStore({
        getState: () => {
            if (!states.has(teams)) {
                states.set(teams, {entities: {teams: {teams}}});
            }
            return states.get(teams);
        },
        subscribe: (l) => {
            hostListeners.add(l);
            return () => hostListeners.delete(l);
        },
    });
});
afterEach(() => {
    cleanup();
    setHostStore(null);
    delete host.basename;
    const errors = consoleError.mock.calls;
    consoleError.mockRestore();
    expect(errors).toEqual([]);
});

describe('message', () => {
    test.each([
        ['@channel @all @here @ann', '`@channel @all @here @ann`'],
        ['~town and #lunch', '`~town and #lunch`'],
        ['# Big **bold** _x_ ~~y~~ | z', '`# Big **bold** _x_ ~~y~~ | z`'],
        ['[click](https://evil.example) https://evil.example ![x](y)', '`[click](https://evil.example) https://evil.example ![x](y)`'],
        ['<script>alert(1)</script> &amp; :tada:', '`<script>alert(1)</script> &amp; :tada:`'],
        ['ends with a backslash \\', '`ends with a backslash \\`'],
        ['a ` b', '``a ` b``'],
        ['a ` b `` c', '```a ` b `` c```'],
        ['a `` b', '```a `` b```'],
        ['a ``` b', '````a ``` b````'],
        ['` @all', '`` ` @all ``'],
        ['@all `', '`` @all ` ``'],
        ['`@all` and `@here`', '`` `@all` and `@here` ``'],
        ['`', '`` ` ``'],
        ['```', '```` ``` ````'],
        ['a\r\n\r\n@all', '`a @all`'],
        ['a\t\t  b\u2028\u00a0@all', '`a b @all`'],
        ['a `\n` b', '``a ` ` b``'],
        ['Ünï 🎉 投票', '`Ünï 🎉 投票`'],
    ])('the title %j is posted as %s, exactly as previewed', async (title, span) => {
        await show({title});
        pick('town');
        await click('Send to channel');
        const message = `New survey: ${span}\n${ORIGIN}/loft/surveys?survey=s1`;
        expect(mocked.createPost.mock.calls).toEqual([['town', message]]);
        const preview = Array.from(screen.getByRole('dialog').querySelectorAll('div')).map((d) => d.textContent);
        expect(preview).toContain(message);
    });

    test.each([
        [undefined, ''],
        ['', ''],
        ['/', ''],
        ['/chat', '/chat'],
        ['/chat/', '/chat'],
        ['/a/chat//', '/a/chat'],
    ])('with the site under %j the address starts with "%s"', async (basename, prefix) => {
        host.basename = basename;
        await show();
        pick('town');
        await click('Send to channel');
        expect(mocked.createPost.mock.calls[0][1]).toBe(`New survey: \`Lunch\`\n${ORIGIN}${prefix}/loft/surveys?survey=s1`);
    });

    test('team name and id are escaped in the address', async () => {
        teams = {t: {name: 'my team'}};
        await show({id: 'a&b=c'});
        expect(screen.getByRole('dialog').textContent).toContain(`${ORIGIN}/my%20team/surveys?survey=a%26b%3Dc`);
    });

    test('the address uses the team of the survey', async () => {
        teams = {t: {name: 'loft'}, u: {name: 'annex'}};
        await show({team_id: 'u'});
        expect(mocked.listMyChannels.mock.calls).toEqual([['u']]);
        expect(screen.getByRole('dialog').textContent).toContain(`${ORIGIN}/annex/surveys?survey=s1`);
    });

    test('without a team name nothing can be sent, until it is known', async () => {
        teams = {};
        await show();
        pick('town');
        expect(button('Send to channel').disabled).toBe(true);
        await act(async () => {
            fireEvent.submit(screen.getByRole('dialog'));
        });
        expect(mocked.createPost).not.toHaveBeenCalled();
        expect(button('Skip').disabled).toBe(false);
        await setTeams({t: {name: 'loft'}});
        await click('Send to channel');
        expect(mocked.createPost.mock.calls[0][1]).toContain('/loft/surveys?survey=s1');
    });
});

describe('channels', () => {
    test('only live public and private channels of the team, by name without regard to case', async () => {
        mocked.listMyChannels.mockResolvedValue([
            channel('c1', {display_name: 'zebra'}),
            channel('c2', {display_name: 'Beta', type: 'P'}),
            channel('c3', {display_name: 'alpha'}),
            channel('c4', {display_name: 'Direct', type: 'D'}),
            channel('c5', {display_name: 'Group', type: 'G'}),
            channel('c6', {display_name: 'Archived', delete_at: 1}),
            channel('c7', {display_name: 'Archived private', type: 'P', delete_at: 1}),
            channel('c8', {display_name: 'Other team', team_id: 'u'}),
            channel('c9', {display_name: 'Direct here', team_id: '', type: 'D'}),
            channel('c10', {display_name: 'Élan'}),
        ]);
        await show();
        expect(options()).toEqual(['Choose a channel', 'alpha', 'Beta', 'Élan', 'zebra']);
    });

    test('two channels with the same name stay two choices', async () => {
        mocked.listMyChannels.mockResolvedValue([channel('c1', {display_name: 'Town'}), channel('c2', {display_name: 'Town'})]);
        await show();
        pick('c2');
        await click('Send to channel');
        expect(mocked.createPost.mock.calls[0][0]).toBe('c2');
    });

    test('nothing is chosen at first, and Send goes off again without a channel', async () => {
        await show();
        expect([select().value, button('Send to channel').disabled]).toEqual(['', true]);
        await act(async () => {
            fireEvent.submit(screen.getByRole('dialog'));
        });
        pick('town');
        expect(button('Send to channel').disabled).toBe(false);
        pick('');
        expect(button('Send to channel').disabled).toBe(true);
        expect(mocked.createPost).not.toHaveBeenCalled();
    });

    test('a failed load uses the text of the screen, and Skip still works', async () => {
        mocked.listMyChannels.mockRejectedValue(new ApiError('sql: /var/lib/x', 500));
        const {onClose} = await show();
        expect(alerts()).toEqual(['Could not load your channels.']);
        expect(button('Send to channel').disabled).toBe(true);
        await click('Skip');
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('a reply after closing is dropped', async () => {
        const good = deferred<HostChannel[]>();
        mocked.listMyChannels.mockReturnValueOnce(good.promise);
        (await show()).unmount();
        await settle(() => good.resolve([channel('town')]));
        expect(screen.queryByRole('dialog')).toBeNull();
    });
});

describe('sending', () => {
    test.each<[unknown, string]>([
        [new ApiError('You do not have the appropriate permissions.', 403), 'You cannot post in that channel.'],
        [new ApiError('forbidden', 404), 'Could not post the message. Try again.'],
        [new ApiError('api.post.create: sql', 500), 'Could not post the message. Try again.'],
        [new TypeError('Failed to fetch'), 'Could not post the message. Try again.'],
    ])('error %#: own text, the dialog and channel stay, and the next try clears it', async (err, message) => {
        const again = deferred<void>();
        mocked.createPost.mockRejectedValueOnce(err).mockReturnValueOnce(again.promise);
        const {onClose} = await show();
        pick('town');
        await click('Send to channel');
        expect([alerts(), select().value]).toEqual([[message], 'town']);
        expect(onClose).not.toHaveBeenCalled();
        await click('Send to channel');
        expect(alerts()).toEqual([]);
        await settle(() => again.resolve(undefined));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(mocked.createPost.mock.calls[1]).toEqual(mocked.createPost.mock.calls[0]);
    });

    test('two submits in the same tick post once; Skip, Send and Escape are off until the reply', async () => {
        const reply = deferred<void>();
        mocked.createPost.mockReturnValue(reply.promise);
        const {onClose} = await show();
        pick('town');
        act(() => {
            fireEvent.submit(screen.getByRole('dialog'));
            fireEvent.submit(screen.getByRole('dialog'));
        });
        expect(mocked.createPost).toHaveBeenCalledTimes(1);
        expect([button('Skip').disabled, button('Send to channel').disabled]).toEqual([true, true]);
        escape();
        await click('Skip');
        expect(onClose).not.toHaveBeenCalled();
        await settle(() => reply.resolve(undefined));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    test('after a failed post Escape and Skip work again', async () => {
        mocked.createPost.mockRejectedValue(new ApiError('', 500));
        const {onClose} = await show();
        pick('town');
        await click('Send to channel');
        escape();
        await click('Skip');
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(mocked.createPost).toHaveBeenCalledTimes(1);
    });

    test.each(['good', 'failed'])('a %s reply after the dialog is gone does not close anything', async (kind) => {
        const reply = deferred<void>();
        mocked.createPost.mockReturnValue(reply.promise);
        const {onClose, unmount} = await show();
        pick('town');
        await click('Send to channel');
        unmount();
        await settle(() => (kind === 'good' ? reply.resolve(undefined) : reply.reject(new ApiError('', 500))));
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe('dialog', () => {
    test.each([
        [true, 'Survey published. The team is being notified.'],
        [false, 'Share in a channel'],
    ])('just published: %s is headed "%s", with focus on Skip', async (justPublished, heading) => {
        await show({}, justPublished);
        screen.getByRole('dialog', {name: heading});
        expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([heading]);
        expect(document.activeElement).toBe(button('Skip'));
    });

    test('Skip and Escape close it without posting; other keys do not close it', async () => {
        const {onClose} = await show();
        pick('town');
        fireEvent.keyDown(screen.getByRole('dialog'), {key: 'a'});
        expect(onClose).not.toHaveBeenCalled();
        escape();
        await click('Skip');
        expect(onClose).toHaveBeenCalledTimes(2);
        expect(mocked.createPost).not.toHaveBeenCalled();
    });
});
