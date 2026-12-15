// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {type JSX} from 'react';

import {isDesktopApp} from '@mattermost/shared/utils/user_agent';
import type {ProductIdentifier} from '@mattermost/types/products';

import useProductRailShown from 'components/product_rail/use_product_rail_shown';

import HistoryButtons from './history_buttons';
import {ProductHeading} from './product_branding';
import ProductSwitcherMenu from './switch_product_menu';

import './left_controls.scss';

type Props = {
    productId: ProductIdentifier;
};

const LeftControls = (props: Props): JSX.Element => {
    // With the product rail shown, the switcher menu sits at the bottom of the rail instead.
    const productRailShown = useProductRailShown();

    return (
        <div className='globalHeader-leftControls'>
            <ProductHeading/>
            {!productRailShown && <ProductSwitcherMenu productId={props.productId}/>}
            {isDesktopApp() && <HistoryButtons/>}
        </div>
    );
};

export default LeftControls;
