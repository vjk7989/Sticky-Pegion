// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {defineMessages, useIntl} from 'react-intl';
import {useDispatch} from 'react-redux';

import {DockLeftIcon} from '@mattermost/compass-icons/components';
import {WithTooltip} from '@mattermost/shared/components/tooltip';

import {setTeamSidebarHidden} from 'actions/views/product_rail';

import ProductSwitcherMenu from 'components/global_header/left_controls/switch_product_menu';
import UserAccountMenu from 'components/user_account_menu';

import Pluggable from 'plugins/pluggable';

import useProductRailShown from './use_product_rail_shown';

const messages = defineMessages({
    showTeamSidebar: {
        id: 'product_rail.showTeamSidebar',
        defaultMessage: 'Show team sidebar',
        description: 'Tooltip and accessible name of the button at the bottom of the product navigation rail, shown while the team sidebar is hidden. It brings the team sidebar back.',
    },
});

type Props = {
    teamSidebarHidden: boolean;
    hasSeveralTeams: boolean;

    // The team sidebar's plugin icons only show in Channels, not in a product.
    showPlugins: boolean;
    productId: string | null;
};

// The bottom of the rail: what the team sidebar leaves when hidden, then the header's product switcher and user menu.
export default function ProductRailBottom({teamSidebarHidden, hasSeveralTeams, showPlugins, productId}: Props) {
    const {formatMessage} = useIntl();
    const dispatch = useDispatch();

    // On mobile the rail stays mounted, hidden by CSS, while the header keeps the menus.
    const shown = useProductRailShown();

    return (
        <div className='ProductRail__bottom'>
            {teamSidebarHidden && (
                <>
                    {/* With the team sidebar hidden, its plugins' icons move here. */}
                    {showPlugins && (
                        <div className='ProductRail__plugins'>
                            <Pluggable pluggableName='BottomTeamSidebar'/>
                        </div>
                    )}
                    {hasSeveralTeams && <WithTooltip title={formatMessage(messages.showTeamSidebar)}>
                        <button
                            type='button'
                            className='ProductRail__showTeamSidebar'
                            aria-label={formatMessage(messages.showTeamSidebar)}
                            onClick={() => dispatch(setTeamSidebarHidden(false))}
                        >
                            <DockLeftIcon size={20}/>
                        </button>
                    </WithTooltip>}
                </>
            )}

            {shown && (
                <>
                    <ProductSwitcherMenu
                        productId={productId}
                        inRail={true}
                    />
                    <UserAccountMenu inRail={true}/>
                </>
            )}
        </div>
    );
}
