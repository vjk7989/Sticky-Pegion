// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

type PigeonLoaderComponent = React.ComponentType<{size?: number; className?: string}>;

// Host-provided (window.Components.PigeonLoader); absent on older hosts and in tests.
const hostPigeonLoader = () => (window as unknown as {Components?: {PigeonLoader?: PigeonLoaderComponent}}).Components?.PigeonLoader;

type Props = {
    size?: number;
    style?: React.CSSProperties;
};

const Loading = ({size = 48, style}: Props) => {
    const PigeonLoader = hostPigeonLoader();
    if (!PigeonLoader) {
        return <div style={style}>{'Loading…'}</div>;
    }

    // The host loader carries its own role="status"; hide it so only this outer status is exposed.
    return (
        <div
            role='status'
            aria-label='Loading…'
            style={style}
        >
            <span aria-hidden={true}>
                <PigeonLoader size={size}/>
            </span>
        </div>
    );
};

export default Loading;
