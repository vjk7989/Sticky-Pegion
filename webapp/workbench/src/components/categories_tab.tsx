// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner, FormDialog} from './hr_form_dialog';
import type {FormField} from './hr_form_dialog';

import {productsInCategory, removeCategory, saveCategory, useInventory} from '../inventory_store';
import {sp} from '../style_tokens';
import type {ProductCategory} from '../types';

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    row: {display: 'flex', alignItems: 'center', gap: sp.space8, padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize14},
    name: {fontWeight: 600},
    grow: {flex: 1, display: 'flex', alignItems: 'center', gap: sp.space12},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

const fields: FormField[] = [{key: 'name', label: 'Name', type: 'text', required: true, maxLength: 128}];

const CategoriesTab = () => {
    const {categories, products} = useInventory();
    const [dialog, setDialog] = useState<'new' | ProductCategory | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    const remove = async (c: ProductCategory) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await removeCategory(c.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        } finally {
            deletingRef.current = false;
            setDeleting(false);
        }
        setConfirmFor('');
    };

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New category'}
                </button>
            </div>
            <ErrorBanner message={error}/>
            {categories.length === 0 && <div style={styles.muted}>{'No categories yet.'}</div>}
            {categories.map((c) => (
                <div
                    key={c.id}
                    style={styles.row}
                >
                    <div style={styles.grow}>
                        <span style={styles.name}>{c.name}</span>
                        <span style={styles.muted}>{`${productsInCategory(products, c.id).length} products`}</span>
                    </div>
                    <div style={styles.actions}>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Rename ${c.name}`}
                            onClick={() => setDialog(c)}
                        >
                            {icon('pencil-outline')}
                        </button>
                        {confirmFor === c.id ? (
                            <>
                                <span>{`Delete "${c.name}"?`}</span>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label={`Confirm delete ${c.name}`}
                                    disabled={deleting}
                                    onClick={() => remove(c)}
                                >
                                    {'Confirm delete'}
                                </button>
                                <button
                                    type='button'
                                    style={control.button}
                                    aria-label='Cancel delete'
                                    disabled={deleting}
                                    onClick={() => setConfirmFor('')}
                                >
                                    {icon('close')}
                                </button>
                            </>
                        ) : (
                            <button
                                type='button'
                                style={control.button}
                                aria-label={`Delete ${c.name}`}
                                onClick={() => setConfirmFor(c.id)}
                            >
                                {icon('trash-can-outline')}
                            </button>
                        )}
                    </div>
                </div>
            ))}
            {dialog && (
                <FormDialog
                    title={dialog === 'new' ? 'New category' : 'Rename category'}
                    fields={fields}
                    initial={dialog === 'new' ? {} : {name: dialog.name}}
                    submitLabel={dialog === 'new' ? 'Create' : 'Save'}
                    onSubmit={(v) => saveCategory(dialog === 'new' ? '' : dialog.id, v.name)}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
};

export default CategoriesTab;
