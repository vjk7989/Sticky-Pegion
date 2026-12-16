// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type React from 'react';

import {sp} from '../style_tokens';

const base = {
    height: sp.controlHeight32,
    padding: `0 ${sp.space8}`,
    borderRadius: sp.radius4,
    border: `1px solid ${sp.border}`,
    background: sp.panelBg,
    color: sp.text,
    font: 'inherit',
    fontSize: sp.fontSize14,
    whiteSpace: 'nowrap',
    boxSizing: 'border-box',
} satisfies React.CSSProperties;

export const control = {
    input: {...base},
    select: {...base},
    button: {...base, cursor: 'pointer'},
    buttonPrimary: {...base, background: sp.primary, color: sp.primaryText, border: 'none', cursor: 'pointer'},
} satisfies Record<string, React.CSSProperties>;
