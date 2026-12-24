// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createPost, uploadChannelFile} from './client';
import {discardRecording, getRecorderState, isSupported, openRecorder, sendRecording, startRecording, stopRecording} from './recorder';

jest.mock('./client', () => ({createPost: jest.fn(), uploadChannelFile: jest.fn()}));

class FakeTrack {
    readyState = 'live';
    private ended: Array<() => void> = [];
    constructor(readonly kind: string) {}
    stop() {
        this.readyState = 'ended';
    }
    addEventListener(_: string, fn: () => void) {
        this.ended.push(fn);
    }
    end() {
        this.stop();
        this.ended.forEach((fn) => fn());
    }
}

class FakeStream {
    constructor(readonly tracks: FakeTrack[]) {}
    getTracks = () => this.tracks;
    getVideoTracks = () => this.tracks.filter((t) => t.kind === 'video');
    getAudioTracks = () => this.tracks.filter((t) => t.kind === 'audio');
    addTrack = (t: FakeTrack) => this.tracks.push(t);
}

class FakeRecorder {
    static last: FakeRecorder;
    static isTypeSupported = jest.fn((type: string) => type === 'video/webm');
    state = 'inactive';
    ondataavailable?: (e: {data: Blob}) => void;
    onerror?: () => void;
    onstop?: () => void;
    constructor(readonly stream: FakeStream) {
        FakeRecorder.last = this;
    }
    start() {
        this.state = 'recording';
    }
    emit(bytes: number) {
        this.ondataavailable?.({data: new Blob(['x'.repeat(bytes)])});
    }
    stop() {
        this.state = 'inactive';
        this.onstop?.();
    }
}

const channel = {id: 'c1', teamId: 't1', name: 'Town Square'};
const getDisplayMedia = jest.fn();
const getUserMedia = jest.fn();
const upload = jest.mocked(uploadChannelFile);
const post = jest.mocked(createPost);
let screen: FakeStream;
let voice: FakeStream;

const released = () => [...screen.tracks, ...voice.tracks].every((t) => t.readyState === 'ended');
const warns = () => !window.dispatchEvent(new Event('beforeunload', {cancelable: true}));

async function record(microphone = false, maxFileSize?: number) {
    openRecorder(channel, maxFileSize);
    await startRecording(microphone);
}

beforeAll(() => {
    Object.assign(window, {MediaRecorder: FakeRecorder});
    Object.defineProperty(navigator, 'mediaDevices', {value: {getDisplayMedia, getUserMedia}, configurable: true});
});

beforeEach(() => {
    jest.clearAllMocks();
    screen = new FakeStream([new FakeTrack('video')]);
    voice = new FakeStream([new FakeTrack('audio')]);
    getDisplayMedia.mockResolvedValue(screen);
    getUserMedia.mockResolvedValue(voice);
    upload.mockResolvedValue('file1');
    post.mockResolvedValue();
});

afterEach(discardRecording);

test('records with the microphone, stops, and keeps the first channel', async () => {
    expect(isSupported()).toBe(true);
    await record(true);
    expect(getDisplayMedia).toHaveBeenCalledWith({video: {frameRate: 15}, audio: false});
    expect(openRecorder({id: 'c2', teamId: 't1', name: 'Other'}).channel).toEqual(channel);
    expect(getRecorderState().phase).toBe('recording');
    expect(getRecorderState()).toBe(getRecorderState());
    expect(FakeRecorder.last.stream.tracks).toHaveLength(2);
    expect(warns()).toBe(true);

    FakeRecorder.last.emit(10);
    stopRecording();
    expect(released()).toBe(true);
    expect(getRecorderState()).toMatchObject({phase: 'review', message: ''});
    expect(getRecorderState().file).toMatchObject({name: 'screen-recording.webm', type: 'video/webm', size: 10});
    expect(warns()).toBe(true);

    discardRecording();
    expect(getRecorderState()).toMatchObject({phase: 'idle', channel: null, file: null});
    expect(warns()).toBe(false);
});

test.each([
    ['the screen is refused', () => getDisplayMedia.mockRejectedValue(new Error('NotAllowedError')), 'The screen was not shared, so nothing was recorded.', false],
    ['the microphone is refused', () => getUserMedia.mockRejectedValue(new Error('NotAllowedError')), 'The microphone could not be used. Untick it to record without sound.', true],
    ['sharing stops during the microphone prompt', () => getUserMedia.mockImplementation(async () => {
        screen.tracks[0].end();
        return voice;
    }), 'Screen sharing stopped before the recording began.', true],
    ['no format is supported', () => FakeRecorder.isTypeSupported.mockReturnValueOnce(false).mockReturnValueOnce(false), 'This browser cannot record video in a supported format.', false],
    ['the recorder cannot start', () => jest.spyOn(FakeRecorder.prototype, 'start').mockImplementationOnce(() => {
        throw new Error('NotSupportedError');
    }), 'The recording could not start. Please try again.', true],
])('stays ready when %s', async (_, arrange, message, granted) => {
    arrange();
    await record(true);
    expect(getRecorderState()).toMatchObject({phase: 'ready', starting: false, message});
    expect(screen.tracks.every((t) => t.readyState === 'ended')).toBe(granted);
    expect(warns()).toBe(false);
});

test.each([
    ['sharing is ended by the browser', () => screen.tracks[0].end(), 'Screen sharing was stopped, so the recording ended.'],
    ['the browser stops the recorder before the track reports it', () => {
        screen.tracks[0].stop();
        FakeRecorder.last.stop();
    }, 'Screen sharing was stopped, so the recording ended.'],
    ['the size limit is reached', () => FakeRecorder.last.emit(90), 'The recording reached the size limit and stopped.'],
    ['the recorder fails', () => FakeRecorder.last.onerror?.(), 'The recording stopped early because of a problem.'],
])('keeps the video for review when %s', async (_, act, message) => {
    await record(true, 100);
    FakeRecorder.last.emit(10);
    act();
    expect(released()).toBe(true);
    expect(getRecorderState()).toMatchObject({phase: 'review', message});
});

test('an empty result goes back to ready', async () => {
    await record(true);
    stopRecording();
    expect(released()).toBe(true);
    expect(getRecorderState()).toMatchObject({phase: 'ready', file: null, message: 'Nothing was recorded. Please try again.'});
});

test('discard while the screen prompt is open releases the late stream', async () => {
    let grant: (s: FakeStream) => void = () => {};
    getDisplayMedia.mockReturnValue(new Promise((resolve) => {
        grant = resolve;
    }));
    const started = record(true);
    expect(getRecorderState().starting).toBe(true);
    discardRecording();
    grant(screen);
    await started;
    expect(screen.tracks[0].readyState).toBe('ended');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(getRecorderState().phase).toBe('idle');
});

test('sends once, and a retry after a failed post does not upload again', async () => {
    await record();
    FakeRecorder.last.emit(10);
    stopRecording();

    post.mockRejectedValueOnce(new Error('403'));
    await Promise.all([sendRecording(), sendRecording()]);
    expect(getRecorderState()).toMatchObject({phase: 'review', message: 'The video could not be posted. Try again.'});

    await sendRecording();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('c1', '', ['file1']);
    expect(getRecorderState().phase).toBe('idle');
});

test('a failed upload keeps the video', async () => {
    await record();
    FakeRecorder.last.emit(10);
    stopRecording();
    upload.mockRejectedValueOnce(new Error('413'));
    await sendRecording();
    expect(getRecorderState()).toMatchObject({phase: 'review', message: 'The video could not be uploaded. Try again.'});
    expect(post).not.toHaveBeenCalled();
});
