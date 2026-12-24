// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// The screen recorder's panel. The recording itself lives in ../recorder, so unmounting this stops nothing.
import React, {useEffect, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {discardRecording, sendRecording, startRecording, stopRecording, useRecorder} from '../recorder';
import {sp} from '../style_tokens';

// Bottom left, so it never covers the message box's Send button; below the modals.
const styles = {
    panel: {position: 'fixed', left: sp.space16, bottom: sp.space16, zIndex: 1000, width: 320, maxHeight: '70vh', overflowY: 'auto', padding: sp.space16, borderRadius: sp.radius8, border: `1px solid ${sp.border}`, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowPopup},
    title: {fontWeight: 600, margin: `0 0 ${sp.space8}`, overflowWrap: 'anywhere'},
    choice: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space8},
    status: {display: 'flex', alignItems: 'center', gap: sp.space8, marginBottom: sp.space8},
    dot: {width: sp.space8, height: sp.space8, borderRadius: '50%', background: sp.warning},
    video: {width: '100%', marginBottom: sp.space8},
    bar: {display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: sp.space8},
    send: {...control.buttonPrimary, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis'},
    link: {...control.button, display: 'inline-flex', alignItems: 'center', textDecoration: 'none'},
} satisfies Record<string, React.CSSProperties>;

function button(label: string, onClick: () => void, disabled = false, style: React.CSSProperties = control.button) {
    return (
        <button
            type='button'
            style={style}
            disabled={disabled}
            onClick={onClick}
        >
            {label}
        </button>
    );
}

// Mounted only while ready, so the microphone is off again every time the panel comes back to it.
function Ready({channelName, starting}: {channelName: string; starting: boolean}) {
    const [microphone, setMicrophone] = useState(false);

    return (
        <>
            <p style={styles.title}>{`Record your screen for ${channelName}`}</p>
            <label style={styles.choice}>
                <input
                    type='checkbox'
                    checked={microphone}
                    disabled={starting}
                    onChange={(e) => setMicrophone(e.target.checked)}
                />
                {'Use microphone'}
            </label>
            <div style={styles.bar}>
                {button('Record', () => startRecording(microphone), starting, control.buttonPrimary)}
                {button('Close', discardRecording)}
            </div>
        </>
    );
}

// Its own component, so the one interval ends however the recording does.
function Elapsed({startedAt}: {startedAt: number}) {
    const [now, setNow] = useState(Date.now);

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(timer);
    }, []);

    const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));

    // A timer is not read out as it changes.
    return <span role='timer'>{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`}</span>;
}

function useObjectUrl(file: File | null): string {
    const [made, setMade] = useState<{file: File; url: string} | null>(null);

    useEffect(() => {
        if (!file) {
            return undefined;
        }
        const url = URL.createObjectURL(file);
        setMade({file, url});
        return () => URL.revokeObjectURL(url);
    }, [file]);

    return made && made.file === file ? made.url : '';
}

export default function RecorderPanel() {
    const {phase, channel, starting, startedAt, file, message} = useRecorder();
    const url = useObjectUrl(file);
    const [confirmFor, setConfirmFor] = useState<number | null>(null); // the recording a discard is being asked about

    if (phase === 'idle' || !channel) {
        return null;
    }

    const sending = phase === 'sending';

    const discard = confirmFor === startedAt ? (
        <>
            <span>{'Discard this recording? It can\'t be brought back.'}</span>
            {button('Confirm discard', discardRecording, sending)}
            {button('Keep', () => setConfirmFor(null))}
        </>
    ) : button('Discard', () => setConfirmFor(startedAt), sending);

    return (
        <section
            aria-label='Screen recorder'
            style={styles.panel}
        >
            {(phase === 'ready' || phase === 'review') && <ErrorBanner message={message}/>}
            {phase === 'ready' && (
                <Ready
                    channelName={channel.name}
                    starting={starting}
                />
            )}
            {phase === 'recording' && (
                <>
                    <div style={styles.status}>
                        <span
                            aria-hidden='true'
                            style={styles.dot}
                        />
                        <span>{'Recording'}</span>
                        <Elapsed startedAt={startedAt}/>
                    </div>
                    <p style={styles.title}>{`For ${channel.name}`}</p>
                    <div style={styles.bar}>
                        {button('Stop', stopRecording, false, control.buttonPrimary)}
                        {discard}
                    </div>
                </>
            )}
            {(phase === 'review' || sending) && file && (
                <>
                    {url && (
                        <video // eslint-disable-line jsx-a11y/media-has-caption -- the user's own recording has no captions
                            controls={true}
                            aria-label='Recording preview'
                            src={url}
                            style={styles.video}
                        />
                    )}
                    <p style={styles.title}>{`For ${channel.name}`}</p>
                    {sending && <p role='status'>{'Sending...'}</p>}
                    <div style={styles.bar}>
                        {button(`Send to ${channel.name}`, () => {
                            setConfirmFor(null);
                            sendRecording();
                        }, sending, styles.send)}
                        {url && (
                            <a
                                href={url}
                                download={file.name}
                                style={styles.link}
                            >
                                {'Save to my computer'}
                            </a>
                        )}
                        {discard}
                    </div>
                </>
            )}
        </section>
    );
}
