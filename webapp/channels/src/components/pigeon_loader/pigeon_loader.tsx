// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React from 'react';
import {useIntl} from 'react-intl';

import './pigeon_loader.scss';

type Props = {

    /** Width and height in px. */
    size?: number;
    className?: string;
};

const PigeonLoader = ({size = 48, className}: Props) => {
    const {formatMessage} = useIntl();
    const ariaLabel = formatMessage({id: 'generic_icons.loading', defaultMessage: 'Loading Icon'});

    return (
        <span
            role='status'
            aria-label={ariaLabel}
            className={classNames('PigeonLoader', className)}
        >
            <svg
                xmlns='http://www.w3.org/2000/svg'
                className='sp-pigeon'
                viewBox='0 0 48 48'
                fill='currentColor'
                width={size}
                height={size}
                aria-hidden='true'
            >
                <g className='sp-pigeon__bird'>
                    <g
                        className='sp-pigeon__wing sp-pigeon__wing--far'
                        style={{transformOrigin: '26px 24px'}}
                        opacity='.45'
                    >
                        <path d='M31.5 23.5c-2.5-9.5-9-16.5-17-20-.7 3-.5 5.5.3 8-.8 2-.2 4.5 1 6.5-.2 2.5 1.2 5.5 3.7 7.5 3.5 2.5 9.5 1.5 12-2z'/>
                    </g>
                    <g className='sp-pigeon__body'>
                        <path
                            fillOpacity='.75'
                            d='M32 8.5a8.5 8.5 0 0 1 8.5 8.5c0 2.2-.6 4-1.5 5.5 2.5 7-3.5 16-14.5 16-5.5 0-10-1.8-13-4.5l-7.5.5q-1.5-3.5-1.5-7l9.5-1c3.5-3.5 7.5-5.2 11-5.7.3-1.3.5-2.5.5-3.8A8.5 8.5 0 0 1 32 8.5zM37.5 15.5a3 3 0 1 0-6 0 3 3 0 1 0 6 0zM26.8 11.2q-2.8-1.8-3.3-5 2.7 0 4.8 2-.5-2 .2-3.7 2.5 1.5 3 4.3zM39.6 14.5q4 .3 5.9 3.3-3 1.7-5.8 1.5z'
                        />
                        <circle
                            cx='35.2'
                            cy='15.6'
                            r='1.6'
                        />
                        <path
                            className='sp-pigeon__accent'
                            fill='var(--sp-loader-accent, var(--sp-primary, #205DC2))'
                            d='M23.6 18.6c4.5 3.4 10.5 4 16.2 1.3l-.7 3.1c-5.5 2.5-12 1.8-16-1.7z'
                        />
                    </g>
                    <g
                        className='sp-pigeon__wing sp-pigeon__wing--near'
                        style={{transformOrigin: '24px 25px'}}
                    >
                        <path d='M29.5 24.5c-2.5-9.5-9-16.5-17-20-.7 3-.5 5.5.3 8-.8 2-.2 4.5 1 6.5-.2 2.5 1.2 5.5 3.7 7.5 3.5 2.5 9.5 1.5 12-2z'/>
                    </g>
                </g>
            </svg>
        </span>
    );
};

export default PigeonLoader;
