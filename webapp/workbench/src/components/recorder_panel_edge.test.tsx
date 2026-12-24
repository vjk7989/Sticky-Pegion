// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// The panel on the real recorder module; only the browser and the server are fakes.
import {act, fireEvent, render, screen} from '@testing-library/react';
import React from 'react';

import RecorderPanel from './recorder_panel';

import {createPost, uploadChannelFile} from '../client';
import {discardRecording, getRecorderState, openRecorder} from '../recorder';

jest.mock('../client', () => ({createPost: jest.fn(), uploadChannelFile: jest.fn()}));

const START = 1700000000000;
const QUESTION = 'Discard this recording? It can\'t be brought back.';

class FakeStream {
    readonly track = {
        readyState: 'live',
        stop: jest.fn(() => {
            this.track.readyState = 'ended';
        }),
        addEventListener: jest.fn(),
    };
    getTracks = () => [this.track];
    getVideoTracks = () => [this.track];
    getAudioTracks = () => [];
    addTrack = jest.fn();
}

class FakeRecorder {
    static last: FakeRecorder;
    static isTypeSupported = () => true;
    state = 'inactive';
    ondataavailable?: (e: {data: Blob}) => void;
    onstop?: () => void;
    constructor() {
        FakeRecorder.last = this;
    }
    start() {
        this.state = 'recording';
    }
    stop() {
        this.state = 'inactive';
        this.onstop?.();
    }
}

const getDisplayMedia = jest.fn();
const getUserMedia = jest.fn();
const upload = jest.mocked(uploadChannelFile);
const post = jest.mocked(createPost);
let streams: FakeStream[];
let urls: Set<string>; // made and not yet revoked

const newStream = () => {
    const made = new FakeStream();
    streams.push(made);
    return made;
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', {name});
const names = () => screen.getAllByRole('button').map((b) => b.textContent);
const click = (name: string) => act(async () => {
    fireEvent.click(button(name));
});
const open = (name = 'Town') => act(async () => {
    openRecorder({id: 'c1', teamId: 't1', name});
});
const wait = (ms: number) => act(async () => {
    jest.advanceTimersByTime(ms);
});
const emit = (size = 5) => FakeRecorder.last.ondataavailable?.({data: new Blob(['x'.repeat(size)])});

async function toReview() {
    await click('Record');
    emit();
    await click('Stop');
    expect(getRecorderState().phase).toBe('review');
}

beforeAll(() => {
    Object.assign(window, {MediaRecorder: FakeRecorder});
    Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia, getUserMedia}, configurable: true});
});

beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({now: START});
    streams = [];
    urls = new Set();
    getDisplayMedia.mockImplementation(async () => newStream());
    getUserMedia.mockImplementation(async () => newStream());
    upload.mockResolvedValue('file1');
    post.mockResolvedValue();
    let made = 0;
    URL.createObjectURL = jest.fn(() => {
        made += 1;
        urls.add(`blob:${made}`);
        return `blob:${made}`;
    });
    URL.revokeObjectURL = jest.fn((url: string) => {
        urls.delete(url);
    });
});

afterEach(() => {
    act(() => discardRecording());
    expect(getRecorderState().phase).toBe('idle');
    jest.useRealTimers();
});

test('each phase shows only its own controls', async () => {
    const {container} = render(<RecorderPanel/>);
    expect(container.innerHTML).toBe('');

    await open();
    expect(names()).toEqual(['Record', 'Close']);
    expect(screen.queryByRole('timer')).toBeNull();

    await click('Record');
    expect(names()).toEqual(['Stop', 'Discard']);
    screen.getByText('For Town');
    screen.getByText('Recording');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByLabelText('Recording preview')).toBeNull();

    emit();
    await click('Stop');
    expect(names()).toEqual(['Send to Town', 'Discard']);
    expect(screen.queryByRole('timer')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();

    let sent: (id: string) => void = () => {};
    upload.mockReturnValueOnce(new Promise((resolve) => {
        sent = resolve;
    }));
    await click('Send to Town');
    expect(screen.getByRole('status').textContent).toBe('Sending...');
    expect([button('Send to Town').disabled, button('Discard').disabled]).toEqual([true, true]);
    screen.getByRole('link', {name: 'Save to my computer'});
    await act(async () => sent('file1'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe('');
});

test('while the browser asks, Record and the microphone box are off, and Close still works', async () => {
    let grant: (s: FakeStream) => void = () => {};
    getDisplayMedia.mockReturnValueOnce(new Promise((resolve) => {
        grant = resolve;
    }));
    const {container} = render(<RecorderPanel/>);
    await open();
    await click('Record');
    expect(button('Record').disabled).toBe(true);
    expect((screen.getByLabelText('Use microphone') as HTMLInputElement).disabled).toBe(true);
    await click('Record');
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);

    expect(button('Close').disabled).toBe(false);
    await click('Close');
    expect(container.innerHTML).toBe('');
    const late = newStream();
    await act(async () => grant(late));
    expect(late.track.stop).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe('');
});

test('the microphone choice survives a refusal, and is off again after a recording', async () => {
    getUserMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
    render(<RecorderPanel/>);
    const box = () => screen.getByLabelText('Use microphone') as HTMLInputElement;
    await open();
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(box());
    await click('Record');
    expect(screen.getByRole('alert').textContent).toBe('The microphone could not be used. Untick it to record without sound.');
    expect(box().checked).toBe(true);
    expect(button('Record').disabled).toBe(false);

    await click('Record');
    expect(screen.queryByRole('alert')).toBeNull();
    await click('Stop'); // nothing recorded, so back to ready
    expect(screen.getByRole('alert').textContent).toBe('Nothing was recorded. Please try again.');
    expect(box().checked).toBe(false);
});

describe('timer', () => {
    test('reads 0:00, 0:59, 1:00 and 60:00', async () => {
        render(<RecorderPanel/>);
        await open();
        await click('Record');
        const shown = () => screen.getByRole('timer').textContent;
        expect(shown()).toBe('0:00');
        await wait(59999);
        expect(shown()).toBe('0:59');
        await wait(1);
        expect(shown()).toBe('1:00');
        await wait(59 * 60 * 1000);
        expect(shown()).toBe('60:00');
    });

    test('never goes below zero when the clock jumps back, and recovers', async () => {
        render(<RecorderPanel/>);
        await open();
        await click('Record');
        await wait(5000);
        jest.setSystemTime(START - 3600000);
        await wait(1000);
        expect(screen.getByRole('timer').textContent).toBe('0:00');
        jest.setSystemTime(START + 9000);
        await wait(1000);
        expect(screen.getByRole('timer').textContent).toBe('0:10');
    });

    test('has one interval, which ends with the recording', async () => {
        const started = jest.spyOn(window, 'setInterval');
        const cleared = jest.spyOn(window, 'clearInterval');
        render(<RecorderPanel/>);
        await open();
        await click('Record');
        await wait(3000);
        expect(started).toHaveBeenCalledTimes(1);
        expect(cleared).not.toHaveBeenCalled();
        emit();
        await click('Stop');
        expect(cleared).toHaveBeenCalledWith(started.mock.results[0].value);
    });
});

describe('the discard question', () => {
    test('Keep closes it and changes nothing, while recording and in review', async () => {
        render(<RecorderPanel/>);
        await open();
        await click('Record');
        await click('Discard');
        screen.getByText(QUESTION);
        expect(names()).toEqual(['Stop', 'Confirm discard', 'Keep']);
        await click('Keep');
        expect(screen.queryByText(QUESTION)).toBeNull();
        expect(streams[0].track.stop).not.toHaveBeenCalled();
        emit();
        await click('Stop');
        const before = getRecorderState();
        await click('Discard');
        await click('Keep');
        expect(names()).toEqual(['Send to Town', 'Discard']);
        expect(getRecorderState()).toBe(before);
    });

    test('is not still open for a later recording, whether the first was discarded or sent', async () => {
        const {container} = render(<RecorderPanel/>);
        await open();
        await click('Record');
        await click('Discard');
        await click('Confirm discard');
        expect(container.innerHTML).toBe('');
        expect(streams[0].track.stop).toHaveBeenCalledTimes(1);

        await wait(1000);
        await open();
        await click('Record');
        expect(screen.queryByText(QUESTION)).toBeNull();
        emit();
        await click('Stop');
        await click('Discard');
        await click('Send to Town');
        expect(post).toHaveBeenCalledTimes(1);

        await wait(1000);
        await open();
        await toReview();
        expect(names()).toEqual(['Send to Town', 'Discard']);
    });

    test('is closed by Send, so a failed send cannot be confirmed away by accident', async () => {
        post.mockRejectedValueOnce(new Error('403'));
        render(<RecorderPanel/>);
        await open();
        await toReview();
        await click('Discard');
        await click('Send to Town');
        expect(screen.getByRole('alert').textContent).toBe('The video could not be posted. Try again.');
        expect(names()).toEqual(['Send to Town', 'Discard']);
    });
});

describe('object URLs', () => {
    test.each([
        ['a discard', async () => {
            await click('Discard');
            await click('Confirm discard');
        }],
        ['a send', () => click('Send to Town')],
    ])('one is made per video and revoked by %s', async (_, leave) => {
        render(<RecorderPanel/>);
        await open();
        await toReview();
        await wait(5000);
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
        expect(URL.createObjectURL).toHaveBeenCalledWith(getRecorderState().file);
        expect([...urls]).toEqual(['blob:1']);
        await leave();
        expect(getRecorderState().phase).toBe('idle');
        expect(urls.size).toBe(0);
        expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);

        await wait(1000);
        await open();
        await toReview();
        expect(screen.getByLabelText('Recording preview').getAttribute('src')).toBe('blob:2');
    });

    test('a failed send and its retry keep using the same one', async () => {
        upload.mockRejectedValueOnce(new Error('413'));
        render(<RecorderPanel/>);
        await open();
        await toReview();
        await click('Send to Town');
        expect(screen.getByRole('alert').textContent).toBe('The video could not be uploaded. Try again.');
        expect(screen.getByLabelText('Recording preview').getAttribute('src')).toBe('blob:1');
        expect(screen.getByRole('link').getAttribute('href')).toBe('blob:1');
        expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    });

    test('leaving during review revokes it, and coming back makes a new one for the same video', async () => {
        const first = render(<RecorderPanel/>);
        await open();
        await toReview();
        const {file} = getRecorderState();
        first.unmount();
        expect(urls.size).toBe(0);
        expect(getRecorderState()).toMatchObject({phase: 'review', file});
        const second = render(<RecorderPanel/>);
        expect(screen.getByLabelText('Recording preview').getAttribute('src')).toBe('blob:2');
        expect(jest.mocked(URL.createObjectURL).mock.calls[1][0]).toBe(file);
        second.unmount();
        expect(urls.size).toBe(0);
    });
});

test('leaving Channels while recording stops nothing, and coming back shows the running recording', async () => {
    const {unmount} = render(<RecorderPanel/>);
    await open();
    await click('Record');
    const before = getRecorderState();
    unmount();
    await wait(30000);
    emit(3);
    expect(getRecorderState()).toBe(before);
    expect(streams[0].track.stop).not.toHaveBeenCalled();
    expect(FakeRecorder.last.state).toBe('recording');

    render(<RecorderPanel/>);
    expect(screen.getByRole('timer').textContent).toBe('0:30');
    emit(4);
    await click('Stop');
    expect(getRecorderState().file?.size).toBe(7);
});

test('a video that is sent while the panel is away is gone on return', async () => {
    let sent: (id: string) => void = () => {};
    upload.mockReturnValueOnce(new Promise((resolve) => {
        sent = resolve;
    }));
    const {unmount} = render(<RecorderPanel/>);
    await open();
    await toReview();
    await click('Send to Town');
    unmount();
    await act(async () => sent('file1'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(render(<RecorderPanel/>).container.innerHTML).toBe('');
});

test('everything has a name for screen readers, and the red dot is hidden from them', async () => {
    const {container} = render(<RecorderPanel/>);
    await open();
    screen.getByRole('region', {name: 'Screen recorder'});
    screen.getByRole('checkbox', {name: 'Use microphone'});
    await click('Record');
    screen.getByRole('timer');
    expect(container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('');
    emit();
    await click('Stop');
    expect(screen.getByLabelText('Recording preview').tagName).toBe('VIDEO');
    expect(screen.getByRole('link', {name: 'Save to my computer'}).getAttribute('download')).toBe('screen-recording.mp4');
});

test.each([
    ['long', 'x'.repeat(64)],
    ['script-like', '<img src=x onerror="alert(1)"><script>alert(2)</script>'],
    ['nameless', 'this conversation'],
])('a %s channel is named as plain text in every phase', async (_, name) => {
    const {container} = render(<RecorderPanel/>);
    await open(name);
    screen.getByText(`Record your screen for ${name}`);
    await click('Record');
    screen.getByText(`For ${name}`);
    emit();
    await click('Stop');
    expect(button(`Send to ${name}`).textContent).toBe(`Send to ${name}`);
    expect(container.querySelector('img, script')).toBeNull();
});
