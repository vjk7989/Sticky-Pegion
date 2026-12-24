// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import RecorderPanel from './recorder_panel';

import * as recorder from '../recorder';
import type {RecorderState} from '../recorder';

jest.mock('../recorder', () => ({
    useRecorder: jest.fn(),
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
    discardRecording: jest.fn(),
    sendRecording: jest.fn(),
}));
const mocked = recorder as jest.Mocked<typeof recorder>;

const base: RecorderState = {phase: 'ready', channel: {id: 'c', teamId: 't', name: 'Town'}, starting: false, startedAt: 0, file: null, message: ''};
const show = (state: Partial<RecorderState>) => mocked.useRecorder.mockReturnValue({...base, ...state});
const click = (name: string) => fireEvent.click(screen.getByRole('button', {name}));

beforeEach(() => {
    jest.resetAllMocks();
    URL.createObjectURL = jest.fn(() => 'blob:one');
    URL.revokeObjectURL = jest.fn();
});
afterEach(() => jest.useRealTimers());

test('idle shows nothing; ready records with the microphone off unless ticked', () => {
    show({phase: 'idle', channel: null});
    const {container, rerender} = render(<RecorderPanel/>);
    expect(container.innerHTML).toBe('');

    show({});
    rerender(<RecorderPanel/>);
    screen.getByText('Record your screen for Town');
    click('Record');
    fireEvent.click(screen.getByLabelText('Use microphone'));
    click('Record');
    expect(mocked.startRecording.mock.calls).toEqual([[false], [true]]);
    click('Close');
    expect(mocked.discardRecording).toHaveBeenCalledTimes(1);
});

test('recording counts up, asks before discarding and leaves no interval behind', () => {
    jest.useFakeTimers({now: 10000});
    show({phase: 'recording', startedAt: 10000});
    const {unmount} = render(<RecorderPanel/>);
    act(() => {
        jest.advanceTimersByTime(65000);
    });
    expect(screen.getByRole('timer').textContent).toBe('1:05');
    click('Stop');
    click('Discard');
    screen.getByText('Discard this recording? It can\'t be brought back.');
    expect(mocked.discardRecording).not.toHaveBeenCalled();
    click('Confirm discard');
    expect(mocked.stopRecording).toHaveBeenCalledTimes(1);
    expect(mocked.discardRecording).toHaveBeenCalledTimes(1);
    unmount();
    expect(jest.getTimerCount()).toBe(0);
});

test('review previews, saves and sends one object URL, and releases it', () => {
    const file = new File(['x'], 'screen-recording.webm', {type: 'video/webm'});
    show({phase: 'review', file, message: 'The video could not be posted. Try again.'});
    const {rerender, unmount} = render(<RecorderPanel/>);
    expect(screen.getByRole('alert').textContent).toBe('The video could not be posted. Try again.');
    expect(screen.getByLabelText('Recording preview').getAttribute('src')).toBe('blob:one');
    const save = screen.getByRole('link', {name: 'Save to my computer'});
    expect([save.getAttribute('href'), save.getAttribute('download')]).toEqual(['blob:one', 'screen-recording.webm']);
    click('Send to Town');
    expect(mocked.sendRecording).toHaveBeenCalledTimes(1);

    show({phase: 'sending', file});
    rerender(<RecorderPanel/>);
    screen.getByText('Sending...');
    expect((screen.getByRole('button', {name: 'Send to Town'}) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', {name: 'Discard'}) as HTMLButtonElement).disabled).toBe(true);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:one');
    expect(mocked.discardRecording).not.toHaveBeenCalled();
    expect(mocked.stopRecording).not.toHaveBeenCalled();
});

test('a long channel name is cut short on the Send button and shown in full beside it', () => {
    const name = 'n'.repeat(64);
    show({phase: 'review', channel: {id: 'c', teamId: 't', name}, file: new File(['x'], 'a.webm')});
    render(<RecorderPanel/>);
    const {style} = screen.getByRole('button', {name: `Send to ${name}`});
    expect([style.maxWidth, style.overflow, style.textOverflow, style.whiteSpace]).toEqual(['100%', 'hidden', 'ellipsis', 'nowrap']);
    screen.getByText(`For ${name}`);
});
