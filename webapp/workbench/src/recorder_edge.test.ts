// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react';
import React from 'react';

import {createPost, uploadChannelFile} from './client';
import {discardRecording, getRecorderState, isSupported, openRecorder, sendRecording, startRecording, stopRecording, useRecorder} from './recorder';

jest.mock('./client', () => ({createPost: jest.fn(), uploadChannelFile: jest.fn()}));

const MB = 1024 * 1024;
const SHARING_STOPPED = 'Screen sharing was stopped, so the recording ended.';
const SIZE_LIMIT = 'The recording reached the size limit and stopped.';
const PROBLEM = 'The recording stopped early because of a problem.';
const NOTHING = 'Nothing was recorded. Please try again.';
const NO_SCREEN = 'The screen was not shared, so nothing was recorded.';
const NO_MICROPHONE = 'The microphone could not be used. Untick it to record without sound.';
const NO_START = 'The recording could not start. Please try again.';
const POST_FAILED = 'The video could not be posted. Try again.';
const UPLOAD_FAILED = 'The video could not be uploaded. Try again.';

class FakeTrack {
    readyState = 'live';
    stops = 0;
    private ended: Array<() => void> = [];
    constructor(readonly kind: string) {}
    stop() {
        this.stops += 1;
        this.readyState = 'ended';
    }
    addEventListener(type: string, fn: () => void) {
        if (type === 'ended') {
            this.ended.push(fn);
        }
    }

    // The browser's own "Stop sharing" control: no stop() call, but an event.
    end() {
        this.readyState = 'ended';
        this.ended.forEach((fn) => fn());
    }
}

class FakeStream {
    constructor(readonly tracks: FakeTrack[]) {}
    getTracks = () => [...this.tracks];
    getVideoTracks = () => this.tracks.filter((t) => t.kind === 'video');
    getAudioTracks = () => this.tracks.filter((t) => t.kind === 'audio');
    addTrack = (t: FakeTrack) => this.tracks.push(t);
}

// Like a browser: stop() returns at once, and the last chunk and the stop event come later, from flush().
class FakeRecorder {
    static made: FakeRecorder[] = [];
    static formats = ['video/webm'];
    static failOn = '';
    static isTypeSupported = (type: string) => FakeRecorder.formats.includes(type);
    static get last() {
        return FakeRecorder.made[FakeRecorder.made.length - 1];
    }
    state = 'inactive';
    stops = 0;
    timeslice = 0;
    ondataavailable?: (e: {data: Blob}) => void;
    onerror?: () => void;
    onstop?: () => void;
    constructor(readonly stream: FakeStream, readonly options: {mimeType: string}) {
        if (FakeRecorder.failOn === 'constructor') {
            throw new Error('NotSupportedError');
        }
        FakeRecorder.made.push(this);
    }
    start(timeslice: number) {
        if (FakeRecorder.failOn === 'start') {
            throw new Error('InvalidStateError');
        }
        this.timeslice = timeslice;
        this.state = 'recording';
    }
    stop() {
        if (this.state === 'inactive') {
            throw new Error('InvalidStateError');
        }
        this.stops += 1;
        this.state = 'inactive';
    }
    emit(data: Blob) {
        this.ondataavailable?.({data});
    }
    flush(data = new Blob([])) {
        this.state = 'inactive';
        this.emit(data);
        this.onstop?.();
    }
}

const town = {id: 'c1', teamId: 't1', name: 'Town Square'};
const other = {id: 'c2', teamId: 't2', name: 'Other'};
const idle = {phase: 'idle', channel: null, starting: false, startedAt: 0, file: null, message: ''};
const getDisplayMedia = jest.fn();
const getUserMedia = jest.fn();
const upload = jest.mocked(uploadChannelFile);
const post = jest.mocked(createPost);
let screens: FakeStream[]; // every stream handed out, in order
let voices: FakeStream[];

const bytes = (n: number) => new Blob(['x'.repeat(n)]);

// A chunk that reports a size without holding that much memory.
const sized = (size: number) => Object.defineProperty(new Blob(['x']), 'size', {value: size});
const newScreen = () => {
    const made = new FakeStream([new FakeTrack('video')]);
    screens.push(made);
    return made;
};
const newVoice = () => {
    const made = new FakeStream([new FakeTrack('audio')]);
    voices.push(made);
    return made;
};
const allTracks = () => new Set([...screens, ...voices].flatMap((s) => s.tracks));
const live = () => [...allTracks()].filter((t) => t.readyState === 'live').length;
const warns = () => !window.dispatchEvent(new Event('beforeunload', {cancelable: true}));

function pending<T>() {
    let resolve: (value: T) => void = () => {};
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<T>((yes, no) => {
        resolve = yes;
        reject = no;
    });
    return {promise, resolve, reject};
}

async function record(microphone = false, maxFileSize?: number) {
    openRecorder(town, maxFileSize);
    await startRecording(microphone);
    expect(getRecorderState().phase).toBe('recording');
    return FakeRecorder.last;
}

async function review(microphone = false) {
    const made = await record(microphone);
    made.emit(bytes(10));
    stopRecording();
    made.flush();
    expect(getRecorderState().phase).toBe('review');
    return made;
}

beforeAll(() => {
    Object.assign(window, {MediaRecorder: FakeRecorder});
    Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia, getUserMedia}, configurable: true});
});

beforeEach(() => {
    jest.resetAllMocks();
    screens = [];
    voices = [];
    FakeRecorder.made = [];
    FakeRecorder.formats = ['video/webm'];
    FakeRecorder.failOn = '';
    getDisplayMedia.mockImplementation(async () => newScreen());
    getUserMedia.mockImplementation(async () => newVoice());
    upload.mockResolvedValue('file1');
    post.mockResolvedValue();
});

afterEach(() => {
    discardRecording();
    expect(getRecorderState()).toEqual(idle);
    expect(warns()).toBe(false);
    jest.restoreAllMocks();
});

describe.each([['without', false], ['with', true]])('%s the microphone', (_, microphone) => {
    const tracks = microphone ? 2 : 1;

    test('a refused screen asks for nothing else', async () => {
        getDisplayMedia.mockRejectedValue(new Error('NotAllowedError'));
        openRecorder(town);
        await startRecording(microphone);
        expect(getRecorderState()).toEqual({...idle, phase: 'ready', channel: town, message: NO_SCREEN});
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(FakeRecorder.made).toHaveLength(0);
        expect(warns()).toBe(false);
    });

    test('Stop, pressed twice, stops the recorder once, waits for the last chunk and shows no message', async () => {
        const made = await record(microphone);
        expect(live()).toBe(tracks);
        made.emit(bytes(3));
        stopRecording();
        stopRecording();
        expect(made.stops).toBe(1);
        expect(live()).toBe(0);
        expect([...allTracks()].map((t) => t.stops)).toEqual(Array(tracks).fill(1));
        expect(getRecorderState()).toMatchObject({phase: 'recording', file: null});
        expect(warns()).toBe(true);

        made.flush(bytes(4));
        expect(getRecorderState()).toMatchObject({phase: 'review', message: ''});
        expect(getRecorderState().file?.size).toBe(7);
        stopRecording();
        expect(made.stops).toBe(1);
        expect(getRecorderState().phase).toBe('review');
    });

    test.each<[string, (made: FakeRecorder) => void, string]>([
        ['sharing ends', () => screens[0].tracks[0].end(), SHARING_STOPPED],
        ['the size limit is reached', (made) => made.emit(sized(100 * MB)), SIZE_LIMIT],
        ['the recorder reports an error', (made) => made.onerror?.(), PROBLEM],
        ['the recorder has already stopped itself on an error', (made) => {
            made.state = 'inactive';
            made.onerror?.();
        }, PROBLEM],
    ])('when %s, every track is released and the video is kept with the reason', async (_reason, end, message) => {
        const made = await record(microphone);
        made.emit(bytes(3));
        end(made);
        expect(live()).toBe(0);
        expect(made.state).toBe('inactive');
        made.flush(bytes(4));
        expect(getRecorderState()).toMatchObject({phase: 'review', message});
        expect(getRecorderState().file).not.toBeNull();
        expect(warns()).toBe(true);
    });

    test.each(['constructor', 'start'])('when the recorder\'s %s throws, everything is released and a retry works', async (failOn) => {
        FakeRecorder.failOn = failOn;
        openRecorder(town);
        await startRecording(microphone);
        expect(getRecorderState()).toEqual({...idle, phase: 'ready', channel: town, message: NO_START});
        expect(allTracks().size).toBe(tracks);
        expect(live()).toBe(0);
        expect(warns()).toBe(false);

        FakeRecorder.failOn = '';
        await startRecording(microphone);
        expect(getRecorderState()).toMatchObject({phase: 'recording', message: ''});
        expect(live()).toBe(tracks);
    });

    test('sharing that ends in the first moment gives the reason instead of an empty video', async () => {
        const made = await record(microphone);
        screens[0].tracks[0].end();
        made.flush();
        expect(getRecorderState()).toMatchObject({phase: 'ready', starting: false, file: null, message: SHARING_STOPPED});
        expect(live()).toBe(0);
        expect(warns()).toBe(false);
    });

    test('sharing that has ended before the recorder is made never records', async () => {
        getDisplayMedia.mockImplementation(async () => {
            const made = newScreen();
            made.tracks[0].end();
            return made;
        });
        openRecorder(town);
        await startRecording(microphone);
        expect(getRecorderState()).toMatchObject({phase: 'ready', starting: false, message: 'Screen sharing stopped before the recording began.'});
        expect(FakeRecorder.made).toHaveLength(0);
        expect(live()).toBe(0);
    });

    test('an empty result is dropped, and the next recording starts without the old message', async () => {
        const made = await record(microphone);
        stopRecording();
        made.flush();
        expect(getRecorderState()).toMatchObject({phase: 'ready', channel: town, file: null, message: NOTHING});
        expect(warns()).toBe(false);

        await startRecording(microphone);
        expect(getRecorderState()).toMatchObject({phase: 'recording', message: ''});
        FakeRecorder.last.emit(bytes(1));
        stopRecording();
        FakeRecorder.last.flush();
        expect(getRecorderState()).toMatchObject({phase: 'review', message: ''});
    });
});

test('a refused microphone ends the screen share, records nothing, and unticking it then works', async () => {
    getUserMedia.mockRejectedValue(new Error('NotAllowedError'));
    openRecorder(town);
    await startRecording(true);
    expect(getRecorderState()).toEqual({...idle, phase: 'ready', channel: town, message: NO_MICROPHONE});
    expect(screens[0].tracks[0].stops).toBe(1);
    expect(FakeRecorder.made).toHaveLength(0);

    await startRecording(false);
    expect(getRecorderState()).toMatchObject({phase: 'recording', message: ''});
    expect(getUserMedia).toHaveBeenCalledTimes(1);
});

test('the reason of one recording is not shown on the next', async () => {
    const first = await record();
    first.emit(bytes(1));
    screens[0].tracks[0].end();
    first.flush();
    expect(getRecorderState().message).toBe(SHARING_STOPPED);
    discardRecording();
    await review();
    expect(getRecorderState().message).toBe('');
});

test('only the first reason is kept', async () => {
    const made = await record();
    made.emit(sized(100 * MB));
    made.onerror?.();
    screens[0].tracks[0].end();
    made.flush();
    expect(getRecorderState().message).toBe(SIZE_LIMIT);
});

describe('asking for the screen', () => {
    test('happens within the click, before the microphone, without camera or system sound', async () => {
        const prompt = pending<FakeStream>();
        getDisplayMedia.mockReturnValue(prompt.promise);
        openRecorder(town);
        const started = startRecording(true);

        // No await has happened yet.
        expect(getDisplayMedia.mock.calls).toEqual([[{video: {frameRate: 15}, audio: false}]]);
        expect(getRecorderState()).toMatchObject({phase: 'ready', starting: true});
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(warns()).toBe(false);

        prompt.resolve(newScreen());
        await started;
        expect(getUserMedia.mock.calls).toEqual([[{audio: true}]]);
        expect(FakeRecorder.last.timeslice).toBe(1000);
        expect(FakeRecorder.last.stream.tracks.map((t) => t.kind)).toEqual(['video', 'audio']);
    });

    test('happens once, however often Record is pressed', async () => {
        openRecorder(town);
        await Promise.all([startRecording(false), startRecording(true)]);
        await startRecording(true);
        expect(getDisplayMedia).toHaveBeenCalledTimes(1);
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(FakeRecorder.made).toHaveLength(1);
    });

    test('does not happen while idle or in review', async () => {
        await startRecording(true);
        expect(getDisplayMedia).not.toHaveBeenCalled();
        await review();
        await startRecording(true);
        expect(getDisplayMedia).toHaveBeenCalledTimes(1);
        expect(getRecorderState().phase).toBe('review');
    });

    test('does not happen without a supported format', async () => {
        FakeRecorder.formats = [];
        openRecorder(town);
        await startRecording(true);
        expect(getDisplayMedia).not.toHaveBeenCalled();
        expect(getRecorderState()).toEqual({...idle, phase: 'ready', channel: town, message: 'This browser cannot record video in a supported format.'});
    });
});

describe('permission that arrives after a discard', () => {
    test('a late screen is released and cannot disturb the flow that followed', async () => {
        const prompt = pending<FakeStream>();
        getDisplayMedia.mockReturnValueOnce(prompt.promise);
        openRecorder(town);
        const old = startRecording(true);
        discardRecording();
        expect(getRecorderState()).toEqual(idle);

        openRecorder(other);
        await startRecording(false);
        const before = getRecorderState();
        const late = newScreen();
        prompt.resolve(late);
        await old;
        expect(late.tracks[0].stops).toBe(1);
        expect(screens[0].tracks[0].readyState).toBe('live');
        expect(getUserMedia).not.toHaveBeenCalled();
        expect(FakeRecorder.made).toHaveLength(1);
        expect(getRecorderState()).toBe(before);
        expect(before).toMatchObject({phase: 'recording', channel: other});
    });

    test('a late microphone is released, and the screen was released at once', async () => {
        const prompt = pending<FakeStream>();
        getUserMedia.mockReturnValueOnce(prompt.promise);
        openRecorder(town);
        const old = startRecording(true);
        await Promise.resolve();
        expect(getUserMedia).toHaveBeenCalledTimes(1);
        discardRecording();
        expect(screens[0].tracks[0].stops).toBe(1);

        openRecorder(other);
        await startRecording(true);
        const before = getRecorderState();
        const late = newVoice();
        prompt.resolve(late);
        await old;
        expect(late.tracks[0].stops).toBe(1);
        expect(FakeRecorder.made).toHaveLength(1);
        expect(FakeRecorder.last.stream.tracks).toHaveLength(2);
        expect(FakeRecorder.last.stream.tracks.every((t) => t.readyState === 'live')).toBe(true);
        expect(getRecorderState()).toBe(before);
        expect(before).toMatchObject({phase: 'recording', channel: other});
    });

    test.each([['screen', getDisplayMedia], ['microphone', getUserMedia]])('a late refusal of the %s shows no message in the new flow', async (_, prompted) => {
        const prompt = pending<FakeStream>();
        prompted.mockReturnValueOnce(prompt.promise);
        openRecorder(town);
        const old = startRecording(true);
        await Promise.resolve();
        expect(prompted).toHaveBeenCalledTimes(1);
        discardRecording();

        const second = pending<FakeStream>();
        getDisplayMedia.mockReturnValueOnce(second.promise);
        openRecorder(other);
        const started = startRecording(false);
        prompt.reject(new Error('NotAllowedError'));
        await old;
        expect(getRecorderState()).toMatchObject({phase: 'ready', channel: other, starting: true, message: ''});
        second.resolve(newScreen());
        await started;
        expect(getRecorderState().phase).toBe('recording');
        expect(live()).toBe(1);
    });
});

describe('events of an old recorder', () => {
    const lateEvents: Array<[string, (old: FakeRecorder, screen: FakeStream) => void]> = [
        ['data', (old) => old.emit(sized(200 * MB))],
        ['stop', (old) => old.flush(bytes(5))],
        ['error', (old) => old.onerror?.()],
        ['ended', (_, screen) => screen.tracks[0].end()],
    ];

    test.each(lateEvents)('late %s after a discard changes nothing', async (_, fire) => {
        const old = await record(true);
        old.emit(bytes(5));
        discardRecording();
        expect(old.stops).toBe(1);
        expect(live()).toBe(0);
        const before = getRecorderState();
        fire(old, screens[0]);
        expect(getRecorderState()).toBe(before);
        expect(before).toEqual(idle);
        expect(warns()).toBe(false);
    });

    test.each(lateEvents)('late %s cannot reach the next recording', async (_, fire) => {
        const old = await record(true);
        old.emit(bytes(5));
        discardRecording();
        const next = await record(true);
        next.emit(bytes(2));
        const before = getRecorderState();
        old.state = 'recording'; // even a recorder that has not noticed its stop yet
        fire(old, screens[0]);
        expect(getRecorderState()).toBe(before);
        expect(next.state).toBe('recording');
        expect(live()).toBe(2);

        stopRecording();
        next.flush(bytes(1));
        expect(getRecorderState()).toMatchObject({phase: 'review', message: ''});
        expect(getRecorderState().file?.size).toBe(3);
    });

    test.each([lateEvents[2], lateEvents[3]])('late %s leaves a finished video alone', async (_, fire) => {
        const old = await review();
        const before = getRecorderState();
        fire(old, screens[0]);
        expect(getRecorderState()).toBe(before);
    });
});

describe('Discard', () => {
    test('between Stop and the last chunk drops the video', async () => {
        const made = await record(true);
        made.emit(bytes(5));
        stopRecording();
        discardRecording();
        made.flush(bytes(5));
        expect(made.stops).toBe(1);
        expect(getRecorderState()).toEqual(idle);
        expect(live()).toBe(0);
    });

    test('in ready clears the message and the channel', async () => {
        getDisplayMedia.mockRejectedValueOnce(new Error('NotAllowedError'));
        openRecorder(town);
        await startRecording(false);
        expect(getRecorderState().message).toBe(NO_SCREEN);
        discardRecording();
        expect(openRecorder(other)).toEqual({...idle, phase: 'ready', channel: other});
    });

    test('while sending does nothing', async () => {
        const sent = pending<string>();
        upload.mockReturnValueOnce(sent.promise);
        await review();
        const sending = sendRecording();
        const before = getRecorderState();
        expect(before.phase).toBe('sending');
        discardRecording();
        expect(getRecorderState()).toBe(before);
        sent.resolve('late');
        await sending;
        expect(post.mock.calls).toEqual([['c1', '', ['late']]]);
        expect(getRecorderState()).toEqual(idle);
    });
});

describe('format', () => {
    test.each([
        [['video/webm', 'video/mp4'], 'video/mp4', 'screen-recording.mp4'],
        [['video/mp4'], 'video/mp4', 'screen-recording.mp4'],
        [['video/webm'], 'video/webm', 'screen-recording.webm'],
    ])('a browser with %s records %s', async (formats, type, name) => {
        FakeRecorder.formats = formats;
        const made = await review();
        expect(made.options.mimeType).toBe(type);
        expect(getRecorderState().file).toMatchObject({name, type});
    });
});

describe('size limit', () => {
    test.each<[string, number | undefined, number]>([
        ['is missing', undefined, 95 * MB],
        ['is 0', 0, 95 * MB],
        ['is not a number', NaN, 95 * MB],
        ['is 100 MB', 100 * MB, 95 * MB],
        ['is above 100 MB', (100 * MB) + 1, 95 * MB],
        ['is huge', Number.MAX_SAFE_INTEGER, 95 * MB],
        ['is just below 100 MB', 99 * MB, 0.95 * 99 * MB],
        ['is small', 1000, 950],
    ])('when the server maximum %s', async (_, maximum, expected) => {
        const limit = Math.ceil(expected);
        let made = await record(true, maximum);
        made.emit(sized(limit - 1));
        expect(made.state).toBe('recording');
        expect(live()).toBe(2);

        // Reached exactly, by the sum of the chunks.
        made.emit(sized(1));
        expect(made.state).toBe('inactive');
        expect(live()).toBe(0);
        made.flush();
        expect(getRecorderState()).toMatchObject({phase: 'review', message: SIZE_LIMIT});
        discardRecording();

        made = await record(true, maximum);
        made.emit(sized(limit + 1));
        expect(made.state).toBe('inactive');
        made.flush();
        expect(getRecorderState().message).toBe(SIZE_LIMIT);
    });

    test('a one-byte maximum stops at the first byte, not before', async () => {
        const made = await record(false, 1);
        made.emit(bytes(0));
        expect(made.state).toBe('recording');
        made.emit(bytes(1));
        expect(made.state).toBe('inactive');
    });

    test('the last chunk after Stop is kept, and passing the limit with it is no early ending', async () => {
        const made = await record(false, 100);
        made.emit(bytes(94));
        stopRecording();
        made.flush(bytes(5));
        expect(getRecorderState()).toMatchObject({phase: 'review', message: ''});
        expect(getRecorderState().file?.size).toBe(99);
    });

    test('a new flow uses its own maximum and counts from zero', async () => {
        let made = await record(false, 100);
        made.emit(bytes(90));
        discardRecording();
        made = await record(false, 200);
        made.emit(bytes(180));
        expect(made.state).toBe('recording');
        made.emit(bytes(10));
        expect(made.state).toBe('inactive');
    });
});

describe('the channel is fixed', () => {
    test('a second open changes neither the channel nor the limit in any phase', async () => {
        const reopen = () => {
            const before = getRecorderState();
            expect(openRecorder(other, 1)).toBe(before);
            expect(getRecorderState()).toBe(before);
            expect(before.channel).toEqual(town);
        };
        const prompt = pending<FakeStream>();
        getDisplayMedia.mockReturnValueOnce(prompt.promise);
        openRecorder(town, 100);
        reopen();
        const started = startRecording(false);
        reopen();
        prompt.resolve(newScreen());
        await started;
        reopen();
        FakeRecorder.last.emit(bytes(50));
        expect(FakeRecorder.last.state).toBe('recording');
        stopRecording();
        reopen();
        FakeRecorder.last.flush();
        reopen();
        const sent = pending<string>();
        upload.mockReturnValueOnce(sent.promise);
        const sending = sendRecording();
        expect(getRecorderState().phase).toBe('sending');
        reopen();
        sent.resolve('file1');
        await sending;
        expect(upload.mock.calls[0][0]).toBe('c1');
        expect(post.mock.calls).toEqual([['c1', '', ['file1']]]);
        expect(openRecorder(other).channel).toEqual(other);
    });
});

describe('sending', () => {
    test('uploads the reviewed file, then posts it with an empty text, and goes straight to idle', async () => {
        const uploaded = pending<string>();
        upload.mockReturnValueOnce(uploaded.promise);
        await review();
        const {file} = getRecorderState();
        const phases: string[] = [];
        const spy = jest.spyOn(React, 'useSyncExternalStore');
        const hook = renderHook(() => useRecorder());
        const stopWatching = spy.mock.calls[0][0](() => phases.push(getRecorderState().phase));

        await act(async () => {
            const first = sendRecording();
            const second = sendRecording();
            expect(post).not.toHaveBeenCalled();
            uploaded.resolve('abc');
            await Promise.all([first, second]);
        });
        expect(upload.mock.calls).toEqual([['c1', file]]);
        expect(upload.mock.calls[0][1]).toBe(file);
        expect(post.mock.calls).toEqual([['c1', '', ['abc']]]);
        expect(phases).toEqual(['sending', 'idle']);
        expect(getRecorderState()).toEqual(idle);
        stopWatching();
        hook.unmount();
    });

    test('does nothing before there is a video', async () => {
        await sendRecording();
        openRecorder(town);
        await sendRecording();
        await startRecording(false);
        await sendRecording();
        expect(upload).not.toHaveBeenCalled();
        expect(getRecorderState().phase).toBe('recording');
    });

    test('after a failed upload, a retry uploads again and clears the message', async () => {
        await review();
        const {file} = getRecorderState();
        upload.mockRejectedValueOnce(new Error('413'));
        await sendRecording();
        expect(getRecorderState()).toMatchObject({phase: 'review', file, message: UPLOAD_FAILED});
        const retry = sendRecording();
        expect(getRecorderState()).toMatchObject({phase: 'sending', message: ''});
        await retry;
        expect(upload).toHaveBeenCalledTimes(2);
        expect(post.mock.calls).toEqual([['c1', '', ['file1']]]);
        expect(getRecorderState()).toEqual(idle);
    });

    test('a post that keeps failing keeps the video and its one upload', async () => {
        await review();
        post.mockRejectedValueOnce(new Error('403')).mockRejectedValueOnce(new Error('500'));
        await sendRecording();
        await sendRecording();
        expect(getRecorderState()).toMatchObject({phase: 'review', message: POST_FAILED});
        expect(getRecorderState().file).not.toBeNull();
        await sendRecording();
        expect(upload).toHaveBeenCalledTimes(1);
        expect(post.mock.calls).toEqual(Array(3).fill(['c1', '', ['file1']]));
    });

    test.each([
        ['discarded after a failed post', async () => {
            post.mockRejectedValueOnce(new Error('403'));
            await sendRecording();
            discardRecording();
        }],
        ['sent', sendRecording],
    ])('a new recording never reuses the file of one that was %s', async (_, end) => {
        await review();
        await end();
        expect(getRecorderState()).toEqual(idle);
        upload.mockResolvedValueOnce('file2');
        await review();
        await sendRecording();
        expect(upload).toHaveBeenCalledTimes(2);
        expect(post).toHaveBeenLastCalledWith('c1', '', ['file2']);
    });
});

test('the page-leave warning is on from the first moment of recording until the video is gone', async () => {
    expect(warns()).toBe(false);
    openRecorder(town);
    expect(warns()).toBe(false);
    await startRecording(false);
    expect(warns()).toBe(true);
    FakeRecorder.last.emit(bytes(1));
    stopRecording();
    expect(warns()).toBe(true);
    FakeRecorder.last.flush();
    expect(warns()).toBe(true);
    post.mockRejectedValueOnce(new Error('403'));
    const failing = sendRecording();
    expect(warns()).toBe(true);
    await failing;
    expect(warns()).toBe(true);
    await sendRecording();
    expect(warns()).toBe(false);
});

describe('the snapshot', () => {
    test('is one object until something changes, and calls that do nothing do not change it', async () => {
        const before = openRecorder(town);
        expect(getRecorderState()).toBe(before);
        stopRecording();
        await sendRecording();
        openRecorder(other);
        expect(getRecorderState()).toBe(before);
        await startRecording(false);
        const recording = getRecorderState();
        expect(recording).not.toBe(before);
        expect(before.phase).toBe('ready');
        FakeRecorder.last.emit(bytes(1));
        expect(getRecorderState()).toBe(recording);
    });

    test('reaches every subscriber, and none that left', () => {
        const spy = jest.spyOn(React, 'useSyncExternalStore');
        const {result, unmount} = renderHook(() => useRecorder());
        const subscribe = spy.mock.calls[0][0];
        const stays = jest.fn();
        const leaves = jest.fn();
        const stopFirst = subscribe(stays);
        const stopSecond = subscribe(leaves);

        act(() => {
            openRecorder(town);
        });
        expect(result.current).toBe(getRecorderState());
        expect(result.current.phase).toBe('ready');
        expect([stays.mock.calls.length, leaves.mock.calls.length]).toEqual([1, 1]);

        stopSecond();
        act(() => discardRecording());
        expect(result.current.phase).toBe('idle');
        expect([stays.mock.calls.length, leaves.mock.calls.length]).toEqual([2, 1]);

        stopFirst();
        unmount();
        openRecorder(town);
        expect(stays).toHaveBeenCalledTimes(2);
    });
});

test.each([
    ['no MediaRecorder', undefined, {getDisplayMedia}],
    ['no mediaDevices, as on plain http', FakeRecorder, undefined],
    ['no getDisplayMedia, as on phones', FakeRecorder, {getUserMedia}],
])('is unsupported with %s', (_, mediaRecorder, mediaDevices) => {
    expect(isSupported()).toBe(true);
    try {
        Object.assign(window, {MediaRecorder: mediaRecorder});
        Object.defineProperty(navigator, 'mediaDevices', {value: mediaDevices, configurable: true});
        expect(isSupported()).toBe(false);
    } finally {
        Object.assign(window, {MediaRecorder: FakeRecorder});
        Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia, getUserMedia}, configurable: true});
    }
});

test('leaving is cancelled as a real browser needs it, where an empty returnValue alone asks nothing', async () => {
    await record();

    // A plain jsdom event treats returnValue = '' as preventDefault(); a real BeforeUnloadEvent does not.
    const leave = Object.defineProperty(new Event('beforeunload', {cancelable: true}), 'returnValue', {value: '', writable: true});
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(true);
});
