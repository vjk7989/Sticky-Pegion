// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import CategoriesTab from './categories_tab';
import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';
import ProductsTab from './products_tab';
import {useCurrentTeamId} from './tracker_main';

import {loadInventory, useInventory} from '../inventory_store';
import {sp} from '../style_tokens';

const TABS = [
    {id: 'products', label: 'Products', Panel: ProductsTab},
    {id: 'categories', label: 'Categories', Panel: CategoriesTab},
];

const styles = {
    root: {height: '100%', padding: sp.space24, overflowY: 'auto', background: sp.panelBg, color: sp.text, border: `1px solid ${sp.border}`, borderRadius: sp.radius8},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    tabs: {display: 'flex', gap: sp.space8, marginBottom: sp.space16},
    active: {...control.buttonPrimary},
} satisfies Record<string, React.CSSProperties>;

function InventoryMain() {
    const teamId = useCurrentTeamId();
    const inventory = useInventory();
    const [tab, setTab] = useState('products');

    useEffect(() => {
        if (teamId) {
            loadInventory(teamId).catch(() => {});
        }
    }, [teamId]);

    const Panel = (TABS.find((t) => t.id === tab) ?? TABS[0]).Panel;

    return (
        <div style={styles.root}>
            <h2 style={styles.title}>{'Inventory'}</h2>
            <div
                role='tablist'
                style={styles.tabs}
            >
                {TABS.map((t) => (
                    <button
                        key={t.id}
                        type='button'
                        role='tab'
                        aria-selected={t.id === tab}
                        style={t.id === tab ? styles.active : control.button}
                        onClick={() => setTab(t.id)}
                    >
                        {t.label}
                    </button>
                ))}
            </div>
            <ErrorBanner message={inventory.error}/>
            <div role='tabpanel'>
                <Panel teamId={teamId}/>
            </div>
        </div>
    );
}

export default InventoryMain;
