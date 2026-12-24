// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// The tab's one screen recording. It lives here because the panel is unmounted outside Channels.
import {useSyncExternalStore} from 'react';

import {createPost, uploadChannelFile} from './client';

export type RecorderChannel = {id: string; teamId: string; name: string};

export type RecorderState = {
    phase: 'idle' | 'ready' | 'recording' | 'review' | 'sending';
    channel: RecorderChannel | null;

    // True while the browser's permission prompts are open.
    starting: boolean;
    startedAt: number;

    // The unsent video, in review and sending.
    file: File | null;
    message: string;
};

const MAX_BYTES = 100 * 1024 * 1024;
const FORMATS = ['video/mp4', 'video/webm'];
const SHARING_STOPPED = 'Screen sharing was stopped, so the recording ended.';
const IDLE: RecorderState = {phase: 'idle', channel: null, starting: false, startedAt: 0, file: null, message: ''};

let state = IDLE;
let limit = 0;
let run = 0; // bumped by every start and discard; whatever belongs to an older run is dropped
let stream: MediaStream | null = null;
let recorder: MediaRecorder | null = null;
let note = ''; // why the recording ended, when the user did not end it
let uploadedId = '';
const listeners = new Set<() => void>();

function warnOnLeave(e: BeforeUnloadEvent) {
    e.preventDefault();
    e.returnValue = '';
}

function set(patch: Partial<RecorderState>) {
    state = {...state, ...patch};
    if (state.phase === 'idle' || state.phase === 'ready') {
        window.removeEventListener('beforeunload', warnOnLeave);
    } else {
        window.addEventListener('beforeunload', warnOnLeave);
    }
    listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getRecorderState = () => state;

export const useRecorder = () => useSyncExternalStore(subscribe, getRecorderState);

export const isSupported = () => typeof window.MediaRecorder === 'function' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

const stopTracks = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());

function release() {
    if (stream) {
        stopTracks(stream);
    }
    stream = null;
}

// maxFileSize is the server's, in bytes. A flow that is already open is returned unchanged.
export function openRecorder(channel: RecorderChannel, maxFileSize?: number): RecorderState {
    if (state.phase === 'idle') {
        limit = 0.95 * Math.min(maxFileSize || MAX_BYTES, MAX_BYTES);
        set({phase: 'ready', channel});
    }
    return state;
}

function finish(type: string, chunks: Blob[]) {
    // The browser can stop the recorder itself before the track says that it ended.
    if (stream?.getVideoTracks()[0].readyState === 'ended') {
        note ||= SHARING_STOPPED;
    }
    release();
    recorder = null;
    const file = new File(chunks, `screen-recording.${type.split('/')[1]}`, {type});
    if (file.size === 0) {
        set({phase: 'ready', message: note || 'Nothing was recorded. Please try again.'});
        return;
    }
    set({phase: 'review', file, message: note});
}

export function stopRecording() {
    if (state.phase !== 'recording') {
        return;
    }
    if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
    }
    release();
}

function stopBecause(why: string) {
    note ||= why;
    stopRecording();
}

// Call it straight from a click: the browser only offers the screen then.
export async function startRecording(microphone: boolean): Promise<void> {
    if (state.phase !== 'ready' || state.starting) {
        return;
    }
    const type = FORMATS.find((f) => MediaRecorder.isTypeSupported(f));
    if (!type) {
        set({message: 'This browser cannot record video in a supported format.'});
        return;
    }
    run += 1;
    const mine = run;
    let failure = 'The screen was not shared, so nothing was recorded.';
    set({starting: true, message: ''});
    try {
        const screen = await navigator.mediaDevices.getDisplayMedia({video: {frameRate: 15}, audio: false});
        if (mine !== run) {
            stopTracks(screen);
            return;
        }
        stream = screen;
        if (microphone) {
            failure = 'The microphone could not be used. Untick it to record without sound.';
            const voice = await navigator.mediaDevices.getUserMedia({audio: true});
            if (mine !== run) {
                stopTracks(voice);
                return;
            }
            voice.getAudioTracks().forEach((t) => screen.addTrack(t));
        }
        const [video] = screen.getVideoTracks();
        if (video.readyState === 'ended') {
            failure = 'Screen sharing stopped before the recording began.';
            throw new Error(failure);
        }
        failure = 'The recording could not start. Please try again.';
        const next = new MediaRecorder(screen, {mimeType: type, videoBitsPerSecond: 1000000});
        const chunks: Blob[] = [];
        let size = 0;
        next.ondataavailable = (e) => {
            if (mine !== run) {
                return;
            }
            chunks.push(e.data);
            size += e.data.size;

            // The final chunk of a stop arrives here too, with the recorder already inactive.
            if (size >= limit && next.state === 'recording') {
                stopBecause('The recording reached the size limit and stopped.');
            }
        };
        next.onerror = () => {
            if (mine === run) {
                stopBecause('The recording stopped early because of a problem.');
            }
        };
        next.onstop = () => {
            if (mine === run) {
                finish(type, chunks);
            }
        };
        video.addEventListener('ended', () => {
            if (mine === run) {
                stopBecause(SHARING_STOPPED);
            }
        });
        next.start(1000);
        recorder = next;
        note = '';
        set({phase: 'recording', starting: false, startedAt: Date.now()});
    } catch {
        if (mine === run) {
            release();
            set({starting: false, message: failure});
        }
    }
}

// Drops the recording and closes the flow. A video that is being sent cannot be taken back.
export function discardRecording() {
    if (state.phase === 'sending') {
        return;
    }
    run += 1;
    if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
    }
    recorder = null;
    release();
    uploadedId = '';
    set(IDLE);
}

export async function sendRecording(): Promise<void> {
    const {phase, channel, file} = state;
    if (phase !== 'review' || !channel || !file) {
        return;
    }
    set({phase: 'sending', message: ''});
    try {
        uploadedId ||= await uploadChannelFile(channel.id, file);
        await createPost(channel.id, '', [uploadedId]);
    } catch {
        set({phase: 'review', message: uploadedId ? 'The video could not be posted. Try again.' : 'The video could not be uploaded. Try again.'});
        return;
    }
    uploadedId = '';
    set(IDLE);
}
