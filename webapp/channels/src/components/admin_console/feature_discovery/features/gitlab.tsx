// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {defineMessage} from 'react-intl';

import {LicenseSkus, PRODUCT_LINK_BASE} from 'utils/constants';

import GroupsSVG from './images/groups_svg';

import FeatureDiscovery from '../index';

const GitLabFeatureDiscovery: React.FC = () => {
    return (
        <FeatureDiscovery
            featureName='gitlab'
            minimumSKURequiredForFeature={LicenseSkus.Professional}
            title={defineMessage({
                id: 'admin.gitlab_feature_discovery.title',
                defaultMessage: 'Integrate GitLab SSO with OpenID Connect in Sticky Pigeon Professional',
            })}
            copy={defineMessage({
                id: 'admin.gitlab_feature_discovery.copy',
                defaultMessage: 'When you connect GitLab as your single sign-on provider, your team can access Sticky Pigeon without having to re-enter their GitLab credentials. Available only on Sticky Pigeon Professional and above.',
            })}
            learnMoreURL={`${PRODUCT_LINK_BASE}/docs/administration-guide/onboard/sso-gitlab.html`}
            featureDiscoveryImage={
                <GroupsSVG
                    width={276}
                    height={170}
                />
            }
        />
    );
};

export default GitLabFeatureDiscovery;
