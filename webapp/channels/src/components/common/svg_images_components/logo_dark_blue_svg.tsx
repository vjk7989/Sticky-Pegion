// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import logoImage from 'images/logo.png';

type Props = {
    width?: number;
    height?: number;
    className?: string;
    src?: string;
};

export default (props: Props) => (
    <img
        className={props.className}
        src={props.src ?? logoImage}
        alt='Sticky Pigeon'
        width={props.width}
        height={props.height ?? (props.width ? undefined : 30)}
        style={{objectFit: 'contain'}}
    />
);
