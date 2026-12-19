// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useRef, useState} from 'react';

import {control} from './controls';
import {ErrorBanner} from './hr_form_dialog';

import {productsInCategory, removeProduct, saveProduct, useInventory} from '../inventory_store';
import {sp} from '../style_tokens';
import type {Product} from '../types';

type Props = {teamId: string};
type VariantRow = {key: number; id: string; name: string; sku: string};

const styles = {
    root: {display: 'flex', flexDirection: 'column', gap: sp.space12, color: sp.text},
    bar: {display: 'flex', alignItems: 'center', gap: sp.space8},
    table: {width: '100%', borderCollapse: 'collapse', fontSize: sp.fontSize14},
    th: {textAlign: 'left', padding: sp.space8, borderBottom: `1px solid ${sp.divider}`, fontSize: sp.fontSize12, fontWeight: 600},
    td: {padding: sp.space8, borderBottom: `1px solid ${sp.divider}`},
    name: {fontWeight: 600},
    actions: {display: 'flex', alignItems: 'center', gap: sp.space8},
    muted: {color: sp.textSecondary, fontSize: sp.fontSize12},
    overlay: {position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center', background: sp.overlay},
    dialog: {width: 480, maxHeight: '90vh', overflowY: 'auto', padding: sp.space24, borderRadius: sp.radius8, background: sp.panelBg, color: sp.text, boxShadow: sp.shadowModal},
    title: {fontSize: sp.fontSize20, fontWeight: 600, margin: `0 0 ${sp.space12}`},
    field: {display: 'flex', flexDirection: 'column', gap: sp.space4, marginBottom: sp.space12},
    label: {fontSize: sp.fontSize12, fontWeight: 600},
    wide: {...control.input, width: '100%'},
    variantRow: {display: 'flex', alignItems: 'center', gap: sp.space4, marginBottom: sp.space4},
    footer: {display: 'flex', justifyContent: 'flex-end', gap: sp.space8, marginTop: sp.space16},
} satisfies Record<string, React.CSSProperties>;

const icon = (name: string) => <i className={`icon icon-${name}`}/>;

function ProductDialog({product, defaultCategoryId, onClose}: {product: Product | null; defaultCategoryId: string; onClose: () => void}) {
    const {categories} = useInventory();
    const nextKey = useRef(0);
    const newRow = (id: string, name: string, sku: string): VariantRow => ({key: nextKey.current++, id, name, sku});
    const [name, setName] = useState(product?.name ?? '');
    const [categoryId, setCategoryId] = useState(product?.category_id ?? defaultCategoryId);
    const [rows, setRows] = useState<VariantRow[]>(() => {
        const sorted = [...(product?.variants ?? [])].sort((a, b) => a.position - b.position);
        return sorted.map((v) => newRow(v.id, v.name, v.sku));
    });
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const cancelRef = useRef<HTMLButtonElement>(null);
    const uid = useRef(`product-form-${Math.random().toString(36).slice(2)}`).current;

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    const invalid = !name.trim() || !categoryId || rows.some((r) => !r.name.trim());

    const edit = (key: number, patch: Partial<VariantRow>) => setRows((prev) => prev.map((r) => (r.key === key ? {...r, ...patch} : r)));
    const move = (i: number, d: number) => setRows((prev) => {
        const next = [...prev];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        return next;
    });

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (pendingRef.current || invalid) {
            return;
        }
        pendingRef.current = true;
        setPending(true);
        setError('');
        try {
            await saveProduct(product?.id ?? '', {
                name,
                category_id: categoryId,
                variants: rows.map((r) => (r.id ? {id: r.id, name: r.name, sku: r.sku} : {name: r.name, sku: r.sku})),
            });
            onClose();
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
            pendingRef.current = false;
            setPending(false);
        }
    };

    return (
        <div style={styles.overlay}>
            <form
                role='dialog'
                aria-modal='true'
                aria-labelledby={`${uid}--heading`}
                style={styles.dialog}
                onSubmit={submit}
                onKeyDown={(e) => {
                    if (e.key === 'Escape' && !pending) {
                        onClose();
                    }
                }}
            >
                <h2
                    id={`${uid}--heading`}
                    style={styles.title}
                >
                    {product ? 'Edit product' : 'New product'}
                </h2>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-name`}
                        style={styles.label}
                    >
                        {'Name'}
                    </label>
                    <input
                        id={`${uid}-name`}
                        type='text'
                        required={true}
                        maxLength={255}
                        value={name}
                        style={styles.wide}
                        onChange={(e) => setName(e.target.value)}
                    />
                </div>
                <div style={styles.field}>
                    <label
                        htmlFor={`${uid}-category`}
                        style={styles.label}
                    >
                        {'Category'}
                    </label>
                    <select
                        id={`${uid}-category`}
                        value={categoryId}
                        style={styles.wide}
                        onChange={(e) => setCategoryId(e.target.value)}
                    >
                        {categories.map((c) => (
                            <option
                                key={c.id}
                                value={c.id}
                            >
                                {c.name}
                            </option>
                        ))}
                    </select>
                </div>
                <div style={styles.label}>{'Variants'}</div>
                {rows.map((r, i) => (
                    <div
                        key={r.key}
                        style={styles.variantRow}
                    >
                        <input
                            type='text'
                            aria-label={`Variant ${i + 1} name`}
                            maxLength={255}
                            value={r.name}
                            style={styles.wide}
                            onChange={(e) => edit(r.key, {name: e.target.value})}
                        />
                        <input
                            type='text'
                            aria-label={`Variant ${i + 1} SKU`}
                            maxLength={64}
                            value={r.sku}
                            style={styles.wide}
                            onChange={(e) => edit(r.key, {sku: e.target.value})}
                        />
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Move variant ${i + 1} up`}
                            disabled={i === 0}
                            onClick={() => move(i, -1)}
                        >
                            {icon('chevron-up')}
                        </button>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Move variant ${i + 1} down`}
                            disabled={i === rows.length - 1}
                            onClick={() => move(i, 1)}
                        >
                            {icon('chevron-down')}
                        </button>
                        <button
                            type='button'
                            style={control.button}
                            aria-label={`Remove variant ${i + 1}`}
                            onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}
                        >
                            {icon('close')}
                        </button>
                    </div>
                ))}
                <button
                    type='button'
                    style={control.button}
                    onClick={() => setRows((prev) => [...prev, newRow('', '', '')])}
                >
                    {icon('plus')}{' Add variant'}
                </button>
                <ErrorBanner message={error}/>
                <div style={styles.footer}>
                    <button
                        type='button'
                        ref={cancelRef}
                        style={control.button}
                        disabled={pending}
                        onClick={onClose}
                    >
                        {'Cancel'}
                    </button>
                    <button
                        type='submit'
                        style={control.buttonPrimary}
                        disabled={pending || invalid}
                    >
                        {product ? 'Save' : 'Create'}
                    </button>
                </div>
            </form>
        </div>
    );
}

const ProductsTab: React.FC<Props> = () => {
    const {categories, products} = useInventory();
    const [filter, setFilter] = useState('all');
    const [dialog, setDialog] = useState<'new' | Product | null>(null);
    const [confirmFor, setConfirmFor] = useState('');
    const [error, setError] = useState('');
    const [deleting, setDeleting] = useState(false);
    const deletingRef = useRef(false);

    const remove = async (p: Product) => {
        if (deletingRef.current) {
            return;
        }
        deletingRef.current = true;
        setDeleting(true);
        setError('');
        try {
            await removeProduct(p.id);
        } catch (err) {
            setError(err instanceof Error && err.message ? err.message : 'Something went wrong');
        }
        deletingRef.current = false;
        setDeleting(false);
        setConfirmFor('');
    };

    const shown = productsInCategory(products, filter);
    const noCategories = categories.length === 0;

    return (
        <div style={styles.root}>
            <div style={styles.bar}>
                <select
                    aria-label='Filter by category'
                    value={filter}
                    style={control.input}
                    onChange={(e) => setFilter(e.target.value)}
                >
                    <option value='all'>{'All categories'}</option>
                    {categories.map((c) => (
                        <option
                            key={c.id}
                            value={c.id}
                        >
                            {c.name}
                        </option>
                    ))}
                </select>
                <button
                    type='button'
                    style={control.buttonPrimary}
                    disabled={noCategories}
                    onClick={() => setDialog('new')}
                >
                    {icon('plus')}{' New product'}
                </button>
                {noCategories && <span style={styles.muted}>{'Create a category first.'}</span>}
            </div>
            <ErrorBanner message={error}/>
            {shown.length === 0 && <div style={styles.muted}>{'No products yet.'}</div>}
            {shown.length > 0 && (
                <table style={styles.table}>
                    <thead>
                        <tr>
                            <th style={styles.th}>{'Name'}</th>
                            <th style={styles.th}>{'Category'}</th>
                            <th style={styles.th}>{'Variants'}</th>
                            <th style={styles.th}>{'SKUs'}</th>
                            <th style={styles.th}/>
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map((p) => (
                            <tr key={p.id}>
                                <td style={{...styles.td, ...styles.name}}>{p.name}</td>
                                <td style={styles.td}>{categories.find((c) => c.id === p.category_id)?.name ?? ''}</td>
                                <td style={styles.td}>{p.variants.length}</td>
                                <td style={styles.td}>{[...p.variants].sort((a, b) => a.position - b.position).map((v) => v.sku).filter(Boolean).join(', ')}</td>
                                <td style={styles.td}>
                                    <div style={styles.actions}>
                                        <button
                                            type='button'
                                            style={control.button}
                                            aria-label={`Edit ${p.name}`}
                                            onClick={() => setDialog(p)}
                                        >
                                            {icon('pencil-outline')}
                                        </button>
                                        {confirmFor === p.id ? (
                                            <>
                                                <span>{`Delete "${p.name}"?`}</span>
                                                <button
                                                    type='button'
                                                    style={control.button}
                                                    aria-label={`Confirm delete ${p.name}`}
                                                    disabled={deleting}
                                                    onClick={() => remove(p)}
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
                                                    {'Cancel'}
                                                </button>
                                            </>
                                        ) : (
                                            <button
                                                type='button'
                                                style={control.button}
                                                aria-label={`Delete ${p.name}`}
                                                onClick={() => setConfirmFor(p.id)}
                                            >
                                                {icon('trash-can-outline')}
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
            {dialog && (
                <ProductDialog
                    product={dialog === 'new' ? null : dialog}
                    defaultCategoryId={categories[0]?.id ?? ''}
                    onClose={() => setDialog(null)}
                />
            )}
        </div>
    );
};

export default ProductsTab;
