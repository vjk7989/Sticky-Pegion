// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {useIntl} from 'react-intl';

import iconUrl from 'images/favicon/android-chrome-192x192.png';

export default function MattermostLogo(props: React.HTMLAttributes<HTMLSpanElement>) {
    const {formatMessage} = useIntl();
    return (
        <span {...props}>
            <img
                src={iconUrl}
                alt=''
                role='img'
                aria-label={formatMessage({id: 'generic_icons.mattermost', defaultMessage: 'Sticky Pigeon Logo'})}
                style={{width: '100%', height: '100%'}}
            />
        </span>
    );
}
