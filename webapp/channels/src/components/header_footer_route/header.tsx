// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React from 'react';
import {useSelector} from 'react-redux';
import {Link} from 'react-router-dom';

import {getConfig} from 'mattermost-redux/selectors/entities/general';

import BackButton from 'components/common/back_button';

import logoImage from 'images/logo.png';
import logoWhiteImage from 'images/logoWhite.png';

import './header.scss';

export type HeaderProps = {
    alternateLink?: React.ReactElement<any>;
    backButtonURL?: string;
    onBackButtonClick?: React.EventHandler<React.MouseEvent>;
};

const Header = ({alternateLink, backButtonURL, onBackButtonClick}: HeaderProps) => {
    const {SiteName} = useSelector(getConfig);

    const ariaLabel = !SiteName || SiteName === 'Mattermost' ? 'Sticky Pigeon' : SiteName;

    let title: React.ReactNode = SiteName;
    if (!title || title === 'Sticky Pigeon' || title === 'Mattermost') {
        title = (
            <>
                <img
                    className='header-logo-dark'
                    src={logoImage}
                    alt='Sticky Pigeon'
                />
                <img
                    className='header-logo-light'
                    src={logoWhiteImage}
                    alt=''
                    aria-hidden='true'
                />
            </>
        );
    }

    return (
        <div
            data-testid='hfroute-header'
            className={classNames('hfroute-header', {'has-custom-site-name': title})}
        >
            <div className='header-main'>
                <div>
                    {title &&
                        <Link
                            data-testid='header-logo-link'
                            className='header-logo-link'
                            to='/'
                            aria-label={ariaLabel}
                        >
                            {title}
                        </Link>
                    }
                </div>
                {alternateLink}
            </div>
            {onBackButtonClick && (
                <BackButton
                    className='header-back-button'
                    url={backButtonURL}
                    onClick={onBackButtonClick}
                />
            )}
        </div>
    );
};

export default Header;
